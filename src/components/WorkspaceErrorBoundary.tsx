import { Component, type ErrorInfo, type ReactNode } from 'react';

interface WorkspaceErrorBoundaryProps {
  children: ReactNode;
}

interface WorkspaceErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Lightweight top-level error boundary preventing white-screen crashes on
 * corrupt PDFs, storage faults, or transient chunk-load hiccups.
 */
export class WorkspaceErrorBoundary extends Component<
  WorkspaceErrorBoundaryProps,
  WorkspaceErrorBoundaryState
> {
  public state: WorkspaceErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): WorkspaceErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected workspace error occurred.',
    };
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is surfaced cleanly in the recovery UI without noisy logging.
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex h-full w-full items-center justify-center bg-[#EAECEF] p-6 text-neutral-900"
      >
        <div className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-5 shadow-md">
          <h2 className="text-sm font-semibold text-neutral-900">Workspace paused</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-neutral-600">{this.state.message}</p>
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Reload app
            </button>
          </div>
        </div>
      </div>
    );
  }
}
