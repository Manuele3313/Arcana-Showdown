import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <main className="loading-page" role="alert">
        <h2>Something went wrong</h2>
        <p className="error-boundary-copy">
          The table hit an unexpected display error. Reload the page to restore your active session.
        </p>
        <div className="error-boundary-actions">
          <button
            type="button"
            className="button button-primary"
            onClick={() => window.location.reload()}
          >
            Reload Page
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => window.location.assign("/")}
          >
            Return to Lobby
          </button>
        </div>
      </main>
    );
  }
}
