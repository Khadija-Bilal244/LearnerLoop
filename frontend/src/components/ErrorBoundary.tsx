import { Component, type ErrorInfo, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error', error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="graph-paper flex min-h-screen items-center justify-center p-6">
        <div className="panel max-w-md p-8">
          <h1 className="text-2xl font-extrabold">This page stopped working</h1>
          <p className="mt-2 text-ink-soft">
            Your answers up to the last saved step are safe. Reload to continue.
          </p>
          <pre className="mt-4 max-h-32 overflow-auto rounded bg-paper p-3 text-xs text-ink-muted">
            {this.state.error.message}
          </pre>
          <button
            className="mt-5 rounded-md bg-pen px-5 py-2.5 font-bold text-white hover:bg-pen-dark"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
