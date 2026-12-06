import { Component, type ErrorInfo, type ReactNode } from "react";

export function reloadApp() {
  const url = new URL(window.location.href);
  url.searchParams.set("app-retry", Date.now().toString());
  window.location.replace(url.toString());
}

export function StartupPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="startup-panel" role="status">
    <h1>창동 틀밭관리</h1>
    <p>{message}</p>
    {onRetry && <button className="primary-button" type="button" onClick={onRetry}>다시 시도</button>}
  </div>;
}

export class StartupErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  componentDidMount() { window.dispatchEvent(new Event("garden-screen-ready")); }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("App startup failed", error, info);
    try { localStorage.setItem("garden-last-startup-error", JSON.stringify({ at: new Date().toISOString(), message: error.message, stack: info.componentStack })); } catch { /* Storage may be unavailable. */ }
  }
  render() {
    return this.state.failed
      ? <StartupPanel message="화면을 여는 중 오류가 발생했습니다. 다시 시도해 주세요." onRetry={reloadApp} />
      : this.props.children;
  }
}
