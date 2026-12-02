import { Component, type ReactNode } from 'react';

/**
 * Keeps one failing section from blanking the whole app: React unmounts everything on an
 * uncaught error, which on the phone showed as an empty screen. The section shows what went
 * wrong and a Reload button instead; the rest of the app keeps working.
 */
export class ErrorBoundary extends Component<{ label: string; children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="notice dangerNotice errorBoundary" role="alert">
      <strong>{this.props.label} hit an error.</strong>
      <span className="muted">{this.state.error.message}</span>
      <button className="secondary" onClick={() => window.location.reload()}>Reload</button>
    </div>;
  }
}
