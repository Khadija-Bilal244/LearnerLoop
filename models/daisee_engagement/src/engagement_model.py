"""Per-frame CNN encoder + temporal model (TCN, GRU or mean) -> engagement logits.

Backbones (model.backbone):
  resnet18           ImageNet ResNet18 (torchvision), as in Abedi & Khan (2021)
  enet_b0_affectnet  EfficientNet-B0 trained for facial EXPRESSION recognition on AffectNet
                     (HSEmotion, Savchenko 2022). Get the weights: python scripts/get_face_weights.py
  enet_b0_imagenet   same EfficientNet-B0 with generic ImageNet weights (ablation: is face pre-training the gain?)
Heads (model.head): softmax (4 logits) or corn (3 ordinal logits, see losses.py).
"""
from __future__ import annotations

from pathlib import Path

import torch
import torch.nn as nn

from src.losses import num_outputs

ROOT = Path(__file__).resolve().parents[1]

# parameter-name prefixes of the last blocks, unfrozen in stage 2 when stage2.unfreeze = auto
UNFREEZE_AUTO = {
    "resnet18": ["layer3", "layer4"],
    "enet_b0_affectnet": ["blocks.5", "blocks.6", "conv_head", "bn2"],
    "enet_b0_imagenet": ["blocks.5", "blocks.6", "conv_head", "bn2"],
}


def make_backbone(name: str, pretrained: bool, weights_path: str | None = None) -> tuple[nn.Module, int]:
    if name == "resnet18":
        from torchvision.models import ResNet18_Weights, resnet18
        bb = resnet18(weights=ResNet18_Weights.IMAGENET1K_V1 if pretrained else None)
        bb.fc = nn.Identity()
        return bb, 512
    if name in ("enet_b0_affectnet", "enet_b0_imagenet"):
        import timm
        imagenet = pretrained and name == "enet_b0_imagenet"
        bb = timm.create_model("efficientnet_b0", pretrained=imagenet, num_classes=0)
        if pretrained and name == "enet_b0_affectnet":
            path = Path(weights_path or ROOT / "pretrained/hsemotion_enet_b0.pt")
            if not path.exists():
                raise FileNotFoundError(f"{path} not found; run:  python scripts/get_face_weights.py")
            sd = torch.load(path, map_location="cpu", weights_only=True)
            missing, unexpected = bb.load_state_dict(sd, strict=False)
            if missing or unexpected:
                raise RuntimeError(f"weights do not match EfficientNet-B0: {missing[:3]} {unexpected[:3]}")
        return bb, bb.num_features
    raise ValueError(f"unknown backbone {name}")


class TemporalBlock(nn.Module):
    """Two dilated 1-D convolutions with 'same' padding and a residual connection."""

    def __init__(self, cin, cout, k, dilation, dropout):
        super().__init__()
        pad = (k - 1) * dilation // 2
        self.net = nn.Sequential(
            nn.Conv1d(cin, cout, k, padding=pad, dilation=dilation), nn.BatchNorm1d(cout), nn.ReLU(), nn.Dropout(dropout),
            nn.Conv1d(cout, cout, k, padding=pad, dilation=dilation), nn.BatchNorm1d(cout), nn.ReLU(), nn.Dropout(dropout))
        self.down = nn.Conv1d(cin, cout, 1) if cin != cout else nn.Identity()

    def forward(self, x):
        return torch.relu(self.net(x) + self.down(x))


class EngagementNet(nn.Module):
    def __init__(self, temporal="tcn", pretrained=True, feat_dim=256, tcn_channels=(256, 256), tcn_kernel=3,
                 gru_hidden=256, dropout=0.3, backbone="resnet18", head="softmax", weights_path=None):
        super().__init__()
        self.backbone_name, self.head_kind = backbone, head
        self.backbone, dim = make_backbone(backbone, pretrained, weights_path)
        self.proj = nn.Sequential(nn.Linear(dim, feat_dim), nn.ReLU(), nn.Dropout(dropout))
        self.temporal_kind = temporal
        if temporal == "tcn":
            layers, cin = [], feat_dim
            for i, c in enumerate(tcn_channels):
                layers.append(TemporalBlock(cin, c, tcn_kernel, 2 ** i, dropout))
                cin = c
            self.temporal = nn.Sequential(*layers)
            out = cin
        elif temporal == "gru":
            self.temporal = nn.GRU(feat_dim, gru_hidden, batch_first=True, bidirectional=True)
            out = 2 * gru_hidden
        else:
            self.temporal = None
            out = feat_dim
        self.head = nn.Sequential(nn.Dropout(dropout), nn.Linear(out, num_outputs(head)))

    def frame_features(self, x):               # x [B,T,3,H,W] -> [B,T,D] raw backbone features
        b, t = x.shape[:2]
        return self.backbone(x.flatten(0, 1)).view(b, t, -1)

    def forward(self, x):
        f = self.proj(self.frame_features(x))
        if self.temporal_kind == "tcn":
            f = self.temporal(f.transpose(1, 2)).mean(-1)
        elif self.temporal_kind == "gru":
            f = self.temporal(f)[0].mean(1)
        else:
            f = f.mean(1)
        return self.head(f)

    # --- fine-tuning stages ---------------------------------------------------------------
    def freeze_backbone(self):
        for p in self.backbone.parameters():
            p.requires_grad = False
        self.backbone.eval()

    def unfreeze(self, prefixes="auto"):
        if prefixes == "auto" or prefixes == ["auto"]:
            prefixes = UNFREEZE_AUTO[self.backbone_name]
        prefixes = tuple(prefixes)
        for name, p in self.backbone.named_parameters():
            p.requires_grad = any(name == pre or name.startswith(pre + ".") for pre in prefixes)

    def param_groups(self, lr, backbone_lr, wd):
        bb = [p for p in self.backbone.parameters() if p.requires_grad]
        rest = [p for n, p in self.named_parameters() if not n.startswith("backbone.") and p.requires_grad]
        groups = [{"params": rest, "lr": lr, "weight_decay": wd}]
        if bb:
            groups.append({"params": bb, "lr": backbone_lr, "weight_decay": wd})
        return groups


def build_model(cfg: dict, pretrained: bool | None = None) -> EngagementNet:
    m = cfg["model"]
    return EngagementNet(m["temporal"], m["pretrained"] if pretrained is None else pretrained, m["feat_dim"],
                         tuple(m["tcn_channels"]), m["tcn_kernel"], m["gru_hidden"], m["dropout"],
                         m.get("backbone", "resnet18"), m.get("head", "softmax"), m.get("weights_path"))
