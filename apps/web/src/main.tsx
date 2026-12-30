import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// StrictMode bilinçli olarak kapalı: Sinyal protokolü deposu aynı origin'de
// tekildir ve geliştirme modundaki çift mount aynı anda iki istemci açabilir.
const container = document.getElementById('root');
if (!container) throw new Error('Uygulama kökü bulunamadı.');
createRoot(container).render(<App />);
