import { createRoot } from 'react-dom/client';
import './styles/index.css';
import App from './app/App';
import { wendeThemeAn, leseTheme } from './app/theme';

wendeThemeAn(leseTheme()); // vor dem ersten Bild, damit die Stimmung nicht umspringt
createRoot(document.getElementById('root')!).render(<App />);
