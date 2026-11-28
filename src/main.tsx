import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// 不用 StrictMode：避免开发模式下双重挂载导致装载帧/持久化重复执行
createRoot(document.getElementById('root')!).render(<App />);
