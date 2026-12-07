import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected workstation error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Log sanitized summary only in client console
    console.error('Workstation boundary caught error:', error.message, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="h-screen w-screen flex flex-col items-center justify-center gap-4 p-6 bg-[var(--bg-app)] text-[var(--text-main)]"
        >
          <div className="max-w-md w-full stitch-card p-6 space-y-3 text-center">
            <h1 className="type-section-heading text-[var(--text-main)]">
              Workstation recovered from an unexpected error
            </h1>
            <p className="type-secondary text-[var(--text-muted)]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cursor-pointer"
            >
              Reload Workstation
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
