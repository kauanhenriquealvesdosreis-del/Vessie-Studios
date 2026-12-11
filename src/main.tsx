import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// React DevTools (somente desenvolvimento): inicializa o hook p/ extensão ou backend standalone (porta 8097).
// Em produção este bloco é removido pelo Vite (import.meta.env.DEV = false).
if (import.meta.env.DEV) {
  void import('react-devtools-core')
    .then((mod: any) => {
      try {
        const p = mod.initialize?.();
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      } catch { /* backend standalone/extensão ausente — segue sem DevTools */ }
    })
    .catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(<App />)
