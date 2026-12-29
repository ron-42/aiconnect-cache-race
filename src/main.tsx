import '@fontsource-variable/geist/index.css';
import './page.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Check } from './Check.tsx';
import { Race } from './Race.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main>
      <Race />
      <Check />
    </main>
    <footer>
      <p>Independent project by Ronak Bhalgami. Not made or endorsed by TensorPass.</p>
      <p><a href="https://github.com/ron-42/aiconnect-cache-race">Code, method and raw results</a></p>
    </footer>
  </StrictMode>,
);
