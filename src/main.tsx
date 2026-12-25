import './styles.css';
import './palettes.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Generator from './Generator';
import { syncBrowserColor } from './ui/theme';

// '/chatgpt' is the generator's original address; keep old links working.
const path = window.location.pathname;
const Page = path.startsWith('/generate') || path.startsWith('/chatgpt') ? Generator : App;

syncBrowserColor();

// canvas text does not trigger font loading by itself
void document.fonts?.load('11px B612');

createRoot(document.getElementById('root')!).render(
  <StrictMode><Page /></StrictMode>,
);
