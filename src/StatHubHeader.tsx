import { useEffect, useState } from 'react';
import { readStatStorageStatus, restoreStatSnapshots, subscribeStatStorage } from './services/renderSnapshots';
import './statHub.css';

export default function StatHubHeader({ sport, variant = 'library' }: { sport: 'NFL' | 'NBA'; variant?: 'library' | 'search' }) {
  const [storage, setStorage] = useState(readStatStorageStatus);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const unsubscribe = subscribeStatStorage(() => setStorage(readStatStorageStatus()));
    const connection = () => setOnline(navigator.onLine);
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    void restoreStatSnapshots();
    return () => {
      unsubscribe();
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
    };
  }, []);
  return <header className={`stat-hub-heading${variant === 'search' ? ' stat-hub-heading-hero' : ''}`}>
    {variant === 'search' && <svg className="stat-hub-field" viewBox="0 0 640 220" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" focusable="false">
      <rect x="32" y="16" width="576" height="188" rx="10" />
      <path d="M96 16v188m64-188v188m80-188v188m80-188v188m80-188v188m80-188v188m64-188v188" />
      <circle cx="320" cy="110" r="34" />
      <path d="M96 60h448m-448 100h448" strokeDasharray="2 14" />
    </svg>}
    <div className="stat-hub-heading-copy"><span className="eyebrow">{variant === 'search' ? 'GAMEWIRE · PLAYER ANALYTICS' : 'PLAYER LIBRARY'}</span>
      <h2>{variant === 'search' ? 'Stat Hub' : `${sport} player stats`}</h2>
      <p>{variant === 'search' ? 'Search NFL and NBA players or teams. Explore real game logs, trends, and saved projections.' : 'Search players or choose a team. Open saved game logs and stats.'}</p></div>
    <div className="stat-hub-device" role="status">
      <b>{storage.error ? 'Check device storage' : storage.restoring ? 'Restoring saved stats' : storage.saving ? 'Saving stats'
        : storage.savedAt ? online ? 'Saved on this device' : 'Browsing saved stats' : online ? 'Saves as you browse' : 'Offline'}</b>
      <span>{storage.savedAt ? `Last saved ${new Date(storage.savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
        : 'Downloaded stats reopen without waiting'}</span>
      {storage.error && <span className="stat-hub-storage-error">{storage.error}</span>}
    </div>
  </header>;
}
