import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    error: null,
    componentStack: null
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Renderer ErrorBoundary caught an error:', error, info);
    this.setState({
      error,
      componentStack: info.componentStack ?? null
    });
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    const { error, componentStack } = this.state;
    if (!error) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen w-screen bg-[#16181c] text-zinc-100 p-6 flex items-center justify-center overflow-auto select-text">
        <div className="w-full max-w-2xl rounded-2xl bg-[#1d2026] border border-rose-500/35 p-6 space-y-4 shadow-2xl">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base font-semibold text-rose-200">
                  Ошибка рендера интерфейса
                </h1>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Приложение перехватило исключение React вместо пустого экрана.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={this.handleReload}
              className="px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-zinc-100 border border-white/[0.1] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Перезагрузить
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-[#111317] border border-white/[0.06] text-xs font-mono text-rose-300 break-words">
            {error.name}: {error.message}
          </div>

          {(error.stack || componentStack) && (
            <pre className="p-3.5 rounded-xl bg-[#111317] border border-white/[0.06] text-[11px] font-mono text-zinc-400 overflow-auto max-h-72 whitespace-pre-wrap break-all">
              {error.stack}
              {componentStack ? `\n\nComponent Stack:${componentStack}` : ''}
            </pre>
          )}
        </div>
      </div>
    );
  }
}
