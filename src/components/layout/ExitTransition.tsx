import { useEffect } from 'react';
import { createPortal } from 'react-dom';

/** Saída do CLI estilo Big Picture (portal p/ body): o terminal desfoca/some,
    o ícone surge, gira + zoom com blur e só então a aba troca. */
export function ExitTransition(props: { onDone: () => void }) {
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(props.onDone, reduced ? 250 : 1900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal((
    <div className="bp-overlay" aria-hidden="true">
      <div className="bp-glow" />
      <div className="bp-logo-wrap">
        <img className="bp-logo" src={`${import.meta.env.BASE_URL}icons/vessie.svg`} alt="" width={124} height={124} />
        <div className="bp-word">VESSIE</div>
        <div className="bp-line"><span /></div>
      </div>
    </div>
  ), document.body);
}
