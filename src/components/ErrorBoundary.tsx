import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode; label?: string }
interface State { error: Error | null }

/** Última linha de defesa de renderização: mostra o erro em vez de tela branca. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }
  componentDidCatch(error: Error) { console.error('[ErrorBoundary]', error); }

  render() {
    if (this.state.error) {
      return (
        <div className="lm-empty" role="alert" style={{ margin: 22 }}>
          <strong>Algo deu errado{this.props.label ? ` em ${this.props.label}` : ''}</strong>
          {this.state.error.message}
          <div style={{ marginTop: 12 }}>
            <button className="lm-btn primary" onClick={() => this.setState({ error: null })}>Tentar de novo</button>{' '}
            <button className="lm-btn" onClick={() => window.location.reload()}>Recarregar página</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
