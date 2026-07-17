import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ChatGPTGenerator from './ChatGPTGenerator';
import './styles.css';

const Page = window.location.pathname.startsWith('/chatgpt') ? ChatGPTGenerator : App;

createRoot(document.getElementById('root')!).render(
  <StrictMode><Page /></StrictMode>,
);
