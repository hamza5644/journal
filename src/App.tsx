import { useEffect, useRef, useState } from 'react'
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay } from 'date-fns'

function App() {
  const [view, setView] = useState<'home' | 'journal' | 'gallery'>('home');
  const [users, setUsers] = useState<any[]>([]);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [viewDate, setViewDate] = useState(new Date()); 
  const [entries, setEntries] = useState<any[]>([]);
  const [photos, setPhotos] = useState<any[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [expandedPhoto, setExpandedPhoto] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [lastSavedContent, setLastSavedContent] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [lastSavedPrivate, setLastSavedPrivate] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  
  const draftRef = useRef(draftContent);
  const privateRef = useRef(isPrivate);
  
  const BACKEND_URL = 'https://journal-backend.hamza564.workers.dev'; 
  const IMGBB_API_KEY = 'c0726499cfb69a81f781e7570507791f';

  const [currentUserId, setCurrentUserId] = useState<number>(() => {
    return Number(localStorage.getItem('journal_user_id')) || 1;
  });

  // --- CORE UTILITIES ---
  const handleUserSwitch = (id: number) => {
    setCurrentUserId(id);
    localStorage.setItem('journal_user_id', id.toString());
  };

  const updateLastActive = async () => {
    try {
      await fetch(`${BACKEND_URL}/api/heartbeat/${currentUserId}`, { method: 'POST' });
    } catch (e) { console.error("Heartbeat Error:", e) }
  };

  const backendFetch = async (path: string, init?: RequestInit) => {
    await updateLastActive();
    return fetch(`${BACKEND_URL}${path}`, { cache: 'no-store', ...init });
  };

  const getLastSeenLabel = (lastSeenValue: string | number | Date | null | undefined) => {
    if (!lastSeenValue) return 'Last seen unknown';
    const lastSeenMs = new Date(lastSeenValue).getTime();
    if (Number.isNaN(lastSeenMs)) return 'Last seen unknown';
    const diffMinutes = Math.max(0, Math.floor((Date.now() - lastSeenMs) / 60000));
    if (diffMinutes < 2) return 'Active now';
    if (diffMinutes < 60) {
      return `Last seen ${diffMinutes} minute${diffMinutes === 1 ? '' : 's'} ago`;
    }
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) {
      return `Last seen ${diffHours} hour${diffHours === 1 ? '' : 's'} ago`;
    }
    const diffDays = Math.floor(diffHours / 24);
    return `Last seen ${diffDays} day${diffDays === 1 ? '' : 's'} ago`;
  };

  // --- DATA ACTIONS ---

  const fetchPhotos = async () => {
    try {
      const res = await backendFetch(`/api/photos`);
      const data = await res.json();
      setPhotos(data);
    } catch (e) { console.error("Gallery Error:", e) }
  };

const fetchEntries = async () => {
    try {
      const dateKey = format(selectedDate, 'yyyy-MM-dd');
      
      // The cache-buster forces the browser to pull fresh data
      const cacheBuster = Date.now();
      
      const res = await backendFetch(`/api/journal/${dateKey}?viewerUserId=${currentUserId}&t=${cacheBuster}`);
      const data = await res.json();

      const normalizeEntries = (rows: any[]) =>
        rows.map((entry) => ({
          ...entry,
          userId: Number(entry?.userId),
          is_private: entry?.is_private === 1 || entry?.is_private === true ? 1 : 0
        }));

      if (Array.isArray(data) && data.length > 0) {
        setEntries(normalizeEntries(data));
        return;
      }

      // Fallback with cache-buster included
      const fallbackRes = await backendFetch(`/api/journal/${dateKey}?t=${cacheBuster}`);
      const fallbackData = await fallbackRes.json();
      if (!Array.isArray(fallbackData)) {
        setEntries([]);
        return;
      }

      const sanitized = normalizeEntries(fallbackData).map((entry) => {
        const isPrivate = entry?.is_private === 1 || entry?.is_private === true;
        const isOwner = entry?.userId === currentUserId;
        if (isPrivate && !isOwner) {
          return { ...entry, content: null };
        }
        return entry;
      });

      setEntries(sanitized);
    } catch (e) { console.error("Fetch Entries Error:", e); }
  };

  const handleSave = async (content: string, isPrivateValue: boolean) => {
    setIsSaving(true);
    setSaveError(null);
    const formattedDate = format(selectedDate, 'yyyy-MM-dd');
    const userIdDateColumn = `${currentUserId}_${formattedDate}`;
    try {
      const res = await backendFetch(`/api/journal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          userId: currentUserId, 
          date: formattedDate,
          datecolumn: formattedDate,
          userId_datecolumn: userIdDateColumn,
          content, 
          is_private: isPrivateValue ? 1 : 0 
        })
      });
      if (!res.ok) {
        const errorText = await res.text().catch(() => '');
        throw new Error(`Save failed (${res.status}): ${errorText}`);
      }

      // Update local state immediately to prevent the "reset" flicker
      setEntries((prev) => {
        const newEntry = { 
          userId: currentUserId, 
          content: content,
          date: formattedDate,
          datecolumn: formattedDate,
          userId_datecolumn: userIdDateColumn,
          is_private: isPrivateValue ? 1 : 0 
        };
        const existingIndex = prev.findIndex((entry) => Number(entry.userId) === currentUserId);
        if (existingIndex === -1) return [...prev, newEntry];
        return prev.map((entry) => Number(entry.userId) === currentUserId ? newEntry : entry);
      });

      setIsSaving(false);
      return true;
    } catch (e) {
      console.error("Save Error:", e);
      setSaveError('Sync failed');
      setIsSaving(false);
      return false;
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    const formData = new FormData();
    formData.append('image', file);
    try {
      const res = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success) {
        await backendFetch(`/api/photos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentUserId, url: data.data.url, delete_url: data.data.delete_url })
        });
        fetchPhotos();
      }
    } catch (e) { console.error(e) } finally { setIsUploading(false); }
  };

  const handleDeletePhoto = async (id: string) => {
    const confirmed = window.confirm('Delete this photo? This cannot be undone.');
    if (!confirmed) return;
    try {
      await backendFetch(`/api/photos/${id}`, { method: 'DELETE' });
      fetchPhotos();
    } catch (e) { console.error(e) }
  };

  // ... (keep your imports and existing state at the top)

  // --- NEW: PUSH NOTIFICATION LOGIC ---
  const subscribeToPush = async () => {
    try {
      // 1. Register Service Worker (must be in /public/sw.js)
      const registration = await navigator.serviceWorker.register('/sw.js');
      
      // 2. Request permission silently
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return;

      // 3. Subscribe to the push service
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: 'BIMuX-Q7RLc4ntLvz1pV2IzhoujFRcghnwmkFnh-vg1lHHrb16Fz2o0Oqnctcjf5wxxZuTE2gcKz33ztIcACVhg'
      });

      // 4. Send to your backend
      await backendFetch('/api/push-subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUserId,
          subscription: subscription
        })
      });
    } catch (e) {
      console.log("Silent push setup skipped/failed:", e);
    }
  };

  // --- EFFECTS ---

  // Trigger push setup automatically on load or user switch
  useEffect(() => {
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      subscribeToPush();
    }
  }, [currentUserId]);
  
  // --- EFFECTS ---
  
  // 1. Fetch User Status
  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const res = await backendFetch(`/api/status`);
        const data = await res.json();
        setUsers(data);
      } catch (e) { console.error("Widget Error:", e) }
    };
    fetchStatus();
    const interval = setInterval(fetchStatus, 30000);
    return () => clearInterval(interval);
  }, [currentUserId]);

  // 2. Fetch Entries on Date Change
  useEffect(() => {
    if (view === 'journal') fetchEntries();
  }, [selectedDate, currentUserId, view]);

  // 3. Load Selected Entry into Editor
  useEffect(() => {
    if (view !== 'journal' || isDirty) return; 
    
    const entry = entries.find((e) => Number(e.userId) === currentUserId);
    if (entry) {
      const content = entry.content || '';
      // Ensure we handle both the 1/0 from DB and true/false from local state
      const privateValue = entry.is_private === 1 || entry.is_private === true;
      
      setDraftContent(content);
      setLastSavedContent(content);
      setIsPrivate(privateValue);
      setLastSavedPrivate(privateValue);
    } else {
      setDraftContent('');
      setLastSavedContent('');
      setIsPrivate(false);
      setLastSavedPrivate(false);
    }
  }, [entries, currentUserId, view]);

  // 4. Auto-save Debounce
  useEffect(() => {
    if (view !== 'journal') return;
    if (draftContent === lastSavedContent && isPrivate === lastSavedPrivate) {
      setIsDirty(false);
      return;
    }

    const timeout = setTimeout(() => {
      handleSave(draftContent, isPrivate).then((ok) => {
        if (ok) {
          setLastSavedContent(draftContent);
          setLastSavedPrivate(isPrivate);
          setIsDirty(false); 
        }
      });
    }, 1000); // 1 second debounce for stability

    return () => clearTimeout(timeout);
  }, [draftContent, isPrivate, lastSavedContent, lastSavedPrivate, view]);

  useEffect(() => { draftRef.current = draftContent; }, [draftContent]);
  useEffect(() => { privateRef.current = isPrivate; }, [isPrivate]);

  // --- RENDER LOGIC ---

  if (view === 'journal') {
    const monthStart = startOfMonth(viewDate);
    const monthEnd = endOfMonth(viewDate);
    const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
    const displayOrder = [currentUserId, currentUserId === 1 ? 2 : 1];

    return (
      <div className="min-h-screen bg-gradient-to-br from-[#050007] via-[#12001c] to-[#1a0030] p-6 font-serif text-[#E9D8FF]">
        <div className="max-w-4xl mx-auto">
          <button onClick={() => setView('home')} className="text-[#C6B2FF]/70 mb-8 hover:text-[#E9D8FF] transition-colors">← Back</button>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
            <div>
              <div className="flex justify-between items-center mb-6">
                <button onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1))} className="p-2 hover:bg-[#2A0F45]/60 rounded-full">←</button>
                <h2 className="text-2xl font-light">{format(viewDate, 'MMMM yyyy')}</h2>
                <button onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1))} className="p-2 hover:bg-[#2A0F45]/60 rounded-full">→</button>
              </div>
              <div className="grid grid-cols-7 gap-2">
                {days.map(day => (
                  <button 
                    key={day.toString()}
                    onClick={() => setSelectedDate(day)}
                    className={`aspect-square rounded-2xl flex items-center justify-center text-sm transition-all border
                      ${isSameDay(day, selectedDate) 
                        ? 'bg-gradient-to-br from-[#7C3AED] to-[#C026D3] border-transparent shadow-[0_0_24px_rgba(139,92,246,0.45)] text-[#F4E8FF]' 
                        : 'bg-[#1A0B2E] border-[#3B1D6B] text-[#C6B2FF] hover:border-[#6D28D9] hover:text-[#E9D8FF]'}`}
                  >
                    {format(day, 'd')}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-6">
              <div className="flex justify-between items-center border-b border-[#3B1D6B] pb-4">
                <h3 className="text-xl font-light">{format(selectedDate, 'do MMMM')}</h3>
                <span className="text-[10px] uppercase tracking-widest text-[#BFA8FF] font-bold">
                  {isSaving ? 'Syncing...' : (saveError ? 'Sync failed' : '● Saved')}
                </span>
              </div>
              {displayOrder.map(id => {
                const isMe = id === currentUserId;
                const entry = entries.find(e => Number(e.userId) === id);
                return (
                  <div key={id} className={`p-6 rounded-3xl border ${isMe ? 'bg-[#1A0B2E] border-[#4C1D95] shadow-2xl' : 'bg-[#0C0615] border-[#2A0F45]'}`}>
                    <label className="text-[10px] uppercase tracking-widest mb-3 block font-bold text-[#BFA8FF]">{id === 1 ? 'Hamza' : 'Maryam'}'s entry</label>
                    {isMe ? (
                      <>
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-[10px] uppercase tracking-widest text-[#C6B2FF] font-bold">Private</span>
                          <button
                            type="button"
                            onClick={() => {
                              const nextPrivate = !isPrivate;
                              setIsPrivate(nextPrivate);
                              setIsDirty(true);
                              privateRef.current = nextPrivate;
                              handleSave(draftContent, nextPrivate).then(ok => {
                                if (ok) { setLastSavedPrivate(nextPrivate); setIsDirty(false); }
                              });
                            }}
                            className={`w-12 h-6 rounded-full border transition-colors ${isPrivate ? 'bg-gradient-to-r from-[#7C3AED] to-[#C026D3] border-transparent' : 'bg-[#0C0615] border-[#4C1D95]'}`}
                          >
                            <span className={`block w-5 h-5 bg-white rounded-full shadow transition-transform ${isPrivate ? 'translate-x-6' : 'translate-x-1'}`}></span>
                          </button>
                        </div>
                        <textarea 
                          className="w-full h-40 bg-transparent text-[#E9D8FF] resize-none outline-none placeholder-[#8B7BC1]"
                          placeholder="Write your heart out..."
                          value={draftContent}
                          onChange={(e) => { setDraftContent(e.target.value); setIsDirty(true); }}
                        />
                      </>
                    ) : (
                      <p className="text-[#BFA8FF]/70 italic h-40 overflow-y-auto">
                        {entry?.is_private ? 'Private entry' : (entry?.content || "Waiting...")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'gallery') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#050007] via-[#12001c] to-[#1a0030] p-6 font-serif text-[#E9D8FF]">
        <div className="max-w-4xl mx-auto">
          <button onClick={() => setView('home')} className="text-[#C6B2FF]/70 mb-8">← Back</button>
          <h2 className="text-3xl font-light mb-8 text-[#E9D8FF] text-center">Our Moments</h2>
          <label className="cursor-pointer bg-gradient-to-r from-[#7C3AED] to-[#C026D3] text-[#F4E8FF] px-8 py-4 rounded-full shadow-lg shadow-[#4C1D95]/40 font-bold uppercase text-xs flex justify-center w-full md:w-max mx-auto mb-12 transition-all hover:scale-[1.02] active:scale-[0.98]">
            {isUploading ? 'Uploading...' : 'Add a Memory'}
            <input type="file" className="hidden" onChange={handleUpload} accept="image/*" disabled={isUploading} />
          </label>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {photos.map(photo => (
              <div key={photo.id} className="relative aspect-square bg-[#1A0B2E] rounded-3xl overflow-hidden border border-[#3B1D6B] shadow-2xl">
                <img src={photo.url} className="w-full h-full object-cover cursor-pointer hover:scale-105 transition-transform duration-500" onClick={() => setExpandedPhoto(photo.url)} />
                <button onClick={() => handleDeletePhoto(photo.id)} className="absolute top-2 right-2 bg-[#1A0B2E]/70 backdrop-blur-md text-white w-7 h-7 rounded-full flex items-center justify-center text-xs hover:bg-[#7C3AED] transition-colors">✕</button>
              </div>
            ))}
          </div>
        </div>
        {expandedPhoto && (
          <div className="fixed inset-0 bg-[#09000f]/90 z-50 flex items-center justify-center p-4" onClick={() => setExpandedPhoto(null)}>
            <img src={expandedPhoto} className="max-w-full max-h-[80vh] rounded-2xl shadow-2xl border border-[#4C1D95]" />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#050007] via-[#12001c] to-[#1a0030] p-6 font-serif flex items-center justify-center text-[#E9D8FF]">
      <div className="w-full max-w-md">
        <div className="flex justify-between bg-[#1A0B2E] p-6 rounded-[2.5rem] shadow-2xl border border-[#3B1D6B] mb-6">
          {users.map((u) => (
            <div key={u.id} className="text-center font-sans">
              <p className="font-fancy text-[#E9D8FF] text-base tracking-wide">{u.name}</p>
              <div className="flex items-center justify-center gap-1.5 mt-1">
                <span className={`w-2 h-2 rounded-full ${u.id === currentUserId ? 'bg-[#A855F7]' : 'bg-[#4C1D95]'}`}></span>
                <p className="text-[11px] tracking-wide text-[#BFA8FF] font-semibold">
                  {getLastSeenLabel(u.last_seen ?? u.last_active ?? u.lastActive)}
                </p>
              </div>
            </div>
          ))}
        </div>
        <div className="flex gap-2 mb-10 justify-center">
          {[1, 2].map(id => (
            <button key={id} onClick={() => handleUserSwitch(id)} className={`px-5 py-2.5 rounded-full text-[10px] font-bold uppercase tracking-widest transition-all ${currentUserId === id ? 'bg-gradient-to-r from-[#7C3AED] to-[#C026D3] text-[#F4E8FF] shadow-lg shadow-[#4C1D95]/40' : 'bg-[#1A0B2E] text-[#BFA8FF] border border-[#3B1D6B] hover:border-[#6D28D9]'}`}>
              I am {id === 1 ? 'Hamza' : 'Maryam'}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-4">
          <button onClick={() => setView('journal')} className="w-full py-12 bg-gradient-to-r from-[#7C3AED] to-[#C026D3] text-[#F4E8FF] rounded-[2.5rem] shadow-lg shadow-[#4C1D95]/40 active:scale-[0.98] transition-all">
            <span className="text-2xl font-light tracking-wide">The Journal</span>
          </button>
          <button onClick={() => { setView('gallery'); fetchPhotos(); }} className="w-full py-12 bg-gradient-to-r from-[#7C3AED] to-[#C026D3] text-[#F4E8FF] rounded-[2.5rem] shadow-lg shadow-[#4C1D95]/40 active:scale-[0.98] transition-all">
            <span className="text-2xl font-light tracking-wide">The Gallery</span>
          </button>
        </div>
      </div>
    </div>
  )
}

export default App
