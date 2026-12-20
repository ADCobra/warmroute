import { Component, type ReactNode } from 'react';
import { useT } from '../i18n';

/** Keeps one broken part (often a file that did not download) from blanking the whole app. */
export class Safe extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (this.props.fallback ?? <Failed />) : this.props.children;
  }
}

function Failed() {
  const { t } = useT();
  return (
    <div className="page">
      <div className="alert" role="alert">
        <p>{t('This page could not be opened. Your data is safe.')}</p>
        <button className="btn" onClick={() => window.location.reload()}>{t('Try again')}</button>
      </div>
    </div>
  );
}
