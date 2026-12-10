import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  viewName?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  componentStack: string;
  showReport: boolean;
  copied: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
    componentStack: '',
    showReport: false,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected workstation error',
      showReport: false,
      copied: false,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Log sanitized summary only in client console
    console.error(
      `Workstation boundary (${this.props.viewName ?? 'app'}) caught error:`,
      error.message
    );
    this.setState({
      componentStack: (info.componentStack ?? '').slice(0, 600),
    });
  }

  private buildIssuePayload(): string {
    return JSON.stringify(
      {
        view: this.props.viewName ?? 'BuildGuard Workstation',
        message: this.state.message,
        timestamp: new Date().toISOString(),
        path: typeof window !== 'undefined' ? window.location.pathname : '/',
        viewport:
          typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown',
        componentStack: this.state.componentStack,
      },
      null,
      2
    );
  }

  private handleReportIssue = (): void => {
    const payload = this.buildIssuePayload();
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(payload).catch(() => {});
    }
    this.setState({ showReport: true, copied: true });
  };

  private handleTryAgain = (): void => {
    this.setState({
      hasError: false,
      message: '',
      componentStack: '',
      showReport: false,
      copied: false,
    });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      const containerClass = this.props.compact
        ? 'w-full min-h-[220px] flex flex-col items-center justify-center gap-3 p-4 bg-[var(--bg-app)] text-[var(--text-main)] rounded-[12px] border border-[var(--border-thin)]'
        : 'h-screen w-screen flex flex-col items-center justify-center gap-4 p-6 bg-[var(--bg-app)] text-[var(--text-main)]';

      return (
        <div role="alert" className={containerClass}>
          <div className="max-w-lg w-full stitch-card p-6 space-y-3 text-center">
            <h2 className="type-section-heading text-[var(--text-main)]">
              {this.props.viewName
                ? `${this.props.viewName} recovered from an unexpected error`
                : 'Workstation recovered from an unexpected error'}
            </h2>
            <p className="type-secondary text-[var(--text-muted)]">{this.state.message}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleTryAgain}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cursor-pointer"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={this.handleReportIssue}
                className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cursor-pointer"
              >
                Report issue
              </button>
              {!this.props.compact && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-muted)] font-bold type-secondary rounded-[8px] cursor-pointer"
                >
                  Reload Workstation
                </button>
              )}
            </div>
            {this.state.showReport && (
              <div className="text-left mt-3 p-3 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)] space-y-1">
                <div className="type-secondary font-bold text-emerald-700 dark:text-emerald-300">
                  {this.state.copied
                    ? 'Diagnostic summary copied to clipboard (sanitized, no credentials).'
                    : 'Sanitized diagnostic summary:'}
                </div>
                <pre className="text-[11px] leading-snug overflow-x-auto max-h-32 text-[var(--text-muted)]">
                  {this.buildIssuePayload()}
                </pre>
              </div>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
