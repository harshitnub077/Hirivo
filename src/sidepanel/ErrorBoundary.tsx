import { Component, type ReactNode } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';

/** A screen that crashes says so and offers a way on, instead of leaving the panel blank. */
export class ErrorBoundary extends Component<{ children: ReactNode; onHome?: () => void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('Hirivo screen error:', error);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="view" role="alert">
        <TriangleAlert className="muted" aria-hidden="true" />
        <h1 className="title">This screen stopped working</h1>
        <p className="lede">Your resume, matches and messages are safe. Reload Hirivo to carry on.</p>
        <div className="row">
          <button className="btn primary" onClick={() => location.reload()}><RefreshCw /> Reload</button>
          {this.props.onHome && <button className="btn ghost" onClick={this.props.onHome}>Go to Home</button>}
        </div>
        <details className="small">
          <summary className="muted">What went wrong</summary>
          <p className="small muted">{error.message}</p>
        </details>
      </div>
    );
  }
}
