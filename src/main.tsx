import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Generator from './Generator';
import './styles.css';

// '/chatgpt' is the generator's original address; keep old links working.
const path = window.location.pathname;
const Page = path.startsWith('/generate') || path.startsWith('/chatgpt') ? Generator : App;

createRoot(document.getElementById('root')!).render(
  <StrictMode><Page /></StrictMode>,
);
