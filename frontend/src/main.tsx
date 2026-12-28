import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/tokens.css';
import './styles/app.css';
import './styles/templates.css';

const root = createRoot(document.getElementById('root')!);
if (location.pathname === '/oauth/consent') {
  const params = new URLSearchParams(location.search);
  history.replaceState(null, '', location.pathname);
  void import('./OAuthConsent').then(({ mountConsent }) => mountConsent(root, params));
} else {
  root.render(<App />);
}
