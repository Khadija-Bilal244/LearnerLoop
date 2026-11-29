export async function resetDemo() {
  const { resetDemoData } = await import('@/mock/adapter');
  resetDemoData();
  window.location.assign('/login');
}
