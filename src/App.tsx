import { useCallback, useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { Modal } from './components/Modal';
import { Playlist } from './components/Playlist';
import { Song } from './components/Song';
import { remote } from './api';
import { decorateList, nextDate, prevDate, today, unixOf, yearOf } from './utils';
import { downloadPDF, downloadTopPDF } from './pdf';
import type { Item, Mode } from './types';

const currentYear = dayjs().year() - 1;

const yearsArray: number[] = (() => {
  const arr: number[] = [];
  for (let y = currentYear + 1; y >= 2007; y--) arr.push(y);
  return arr;
})();

export function App() {
  // --- core data ---------------------------------------------------------
  const [actualDate, setActualDate] = useState<string>(today);
  const [latestDate, setLatestDate] = useState<string | null>(null);
  const [currentDate, setCurrentDate] = useState<string | null>(null);
  const [top100year, setTop100Year] = useState<number>(currentYear);

  const [storage, setStorage] = useState<Record<string, Item[]>>({});
  const [top100Storage, setTop100Storage] = useState<Record<number, Item[]>>({});
  const [top10Storage, setTop10Storage] = useState<Record<number, Item[]>>({});

  // --- ui state ----------------------------------------------------------
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>('main');
  const [isLatest, setIsLatest] = useState(false);
  const [errorTxt, setErrorTxt] = useState<string | false>(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragover, setDragover] = useState(false);

  // --- countdown ---------------------------------------------------------
  const [countdownMode, setCountdownMode] = useState(false);
  const [countdownNum, setCountdownNum] = useState(100);

  // --- refs --------------------------------------------------------------
  const contentRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Mirror storage into refs so effects can read latest values without
  // declaring storage as a dependency (which would refire fetches).
  const storageRef = useRef(storage);
  storageRef.current = storage;
  const top100StorageRef = useRef(top100Storage);
  top100StorageRef.current = top100Storage;
  const top10StorageRef = useRef(top10Storage);
  top10StorageRef.current = top10Storage;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const actualDateRef = useRef(actualDate);
  actualDateRef.current = actualDate;

  // --- helpers -----------------------------------------------------------
  const addToStorage = useCallback((date: string, list: Item[]) => {
    setStorage((prev) => {
      const updated = { ...prev, [date]: decorateList(list, date, prev) };
      // If the following week's playlist is already cached, re-decorate it now
      // that we have its prev-week data available.
      const following = nextDate(date);
      if (updated[following]) {
        updated[following] = decorateList(updated[following], following, updated);
      }
      return updated;
    });
  }, []);

  const setPlaylistData = useCallback(
    (data: { date?: string; list?: unknown; error?: string }) => {
      if (data.date) setActualDate(data.date.substring(0, 10));
      if (data.date && data.list) addToStorage(data.date.substring(0, 10), data.list as Item[]);
      if (data.error) setErrorTxt(data.error);
    },
    [addToStorage],
  );

  // Watcher equivalent: when actualDate changes, fetch if not cached.
  useEffect(() => {
    let cancelled = false;

    const fetchPrevIfMissing = (resolvedDate: string) => {
      if (storageRef.current[prevDate(resolvedDate)]) return;
      remote('prev', { pl_date: resolvedDate }).then((data) => {
        if (!cancelled && data.date && data.list) {
          addToStorage(data.date.substring(0, 10), data.list as Item[]);
        }
        // silently ignore errors — missing prev playlist is not an error state
      });
    };

    if (storageRef.current[actualDate]) {
      fetchPrevIfMissing(actualDate);
      return () => { cancelled = true; };
    }

    setLoading(true);
    remote('current', { current_date: actualDate })
      .then((data) => {
        if (cancelled) return;
        const resolvedDate = data.date ? data.date.substring(0, 10) : actualDate;
        if (data.date) setActualDate(resolvedDate);
        if (data.date && data.list) addToStorage(resolvedDate, data.list as Item[]);
        setCurrentDate((prev) => prev ?? resolvedDate);
        if (data.error) setErrorTxt(data.error);
        fetchPrevIfMissing(resolvedDate);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [actualDate, addToStorage]);

  // Top100 / top10 fetch on mode or year change.
  useEffect(() => {
    if (mode === 'main') return;
    const cache = mode === 'top100' ? top100StorageRef : top10StorageRef;
    if (cache.current[top100year]) return;
    const setter = mode === 'top100' ? setTop100Storage : setTop10Storage;

    let cancelled = false;
    setLoading(true);
    remote(mode, { year: top100year })
      .then((data) => {
        // Cache under the requested year, even if the user has moved on. The
        // response must never change top100year: it may arrive late, and the
        // backend sends `year` as a string.
        if (data.list) {
          setter((prev) => ({ ...prev, [top100year]: data.list as Item[] }));
        }
        if (data.error && !cancelled) setErrorTxt(data.error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      setLoading(false);
    };
  }, [mode, top100year]);

  useEffect(() => {
    setCountdownMode(mode === 'top100' && top100year > currentYear);
    setCountdownNum(100);
  }, [mode, top100year]);

  // --- navigation methods -----------------------------------------------
  const current = useCallback(() => {
    setMode('main');
    if (currentDate && storageRef.current[currentDate]) {
      setActualDate(currentDate);
      return;
    }
    setLoading(true);
    remote('current', {})
      .then((data) => {
        setPlaylistData(data);
        if (data.date) setCurrentDate(data.date.substring(0, 10));
      })
      .finally(() => setLoading(false));
  }, [currentDate, setPlaylistData]);

  const latest = useCallback(() => {
    setMode('main');
    if (latestDate && storageRef.current[latestDate]) {
      setActualDate(latestDate);
      return;
    }
    setLoading(true);
    remote('latest', {})
      .then((data) => {
        setPlaylistData(data);
        if (data.date) setLatestDate(data.date.substring(0, 10));
      })
      .finally(() => setLoading(false));
  }, [latestDate, setPlaylistData]);

  const handleLatestToggle = useCallback((checked: boolean) => {
    setIsLatest(checked);
    if (checked) latest();
    else current();
  }, [latest, current]);

  const nextprev = useCallback(
    (isNext: boolean) => {
      setIsLatest(false);
      const m = modeRef.current;
      if (m === 'main') {
        const from = actualDateRef.current;
        const target = isNext ? nextDate(from) : prevDate(from);
        if (storageRef.current[target]) {
          setActualDate(target);
          return;
        }
        setLoading(true);
        remote(isNext ? 'next' : 'prev', { pl_date: from })
          .then((data) => {
            if (actualDateRef.current === from) {
              setPlaylistData(data);
            } else if (data.date && data.list) {
              // The user has already navigated elsewhere: cache, don't jump.
              addToStorage(data.date.substring(0, 10), data.list as Item[]);
            }
          })
          .finally(() => setLoading(false));
      } else {
        const minYear = yearsArray[yearsArray.length - 1];
        const maxYear = yearsArray[0];
        setTop100Year((y) => Math.min(maxYear, Math.max(minYear, isNext ? y + 1 : y - 1)));
      }
    },
    [addToStorage, setPlaylistData],
  );

  // Keep latest move() in a ref so the touch-event effect can call it
  // without re-attaching listeners on every render.
  const moveRef = useRef<(dir: 'left' | 'right') => void>(() => {});

  const move = useCallback(
    (direction: 'left' | 'right') => {
      const el = contentRef.current;
      if (!el) return;
      const cls = 'move' + direction;
      el.classList.add(cls);
      setTimeout(() => {
        el.classList.remove(cls);
        nextprev(direction === 'right');
      }, 300);
    },
    [nextprev],
  );

  moveRef.current = move;

  // --- file upload / delete ---------------------------------------------
  const updateData = useCallback((date: string) => {
    setLatestDate((prev) =>
      prev != null && unixOf(date) > unixOf(prev) ? date : prev,
    );
    setCurrentDate((prev) =>
      prev != null && unixOf(date) <= dayjs().unix() ? date : prev,
    );
    const y = Number(yearOf(date));
    setTop100Storage((prev) => {
      if (!(y in prev)) return prev;
      const next = { ...prev };
      delete next[y];
      return next;
    });
    setTop10Storage((prev) => {
      if (!(y in prev)) return prev;
      const next = { ...prev };
      delete next[y];
      return next;
    });
  }, []);

  const uploadFile = useCallback(
    (file: File) => {
      if (file.size > 5120) {
        setErrorTxt('Playlist file size cannot be more than 5KB');
        return;
      }
      const reader = new FileReader();
      setLoading(true);
      reader.readAsText(file, 'UTF-8');
      reader.onload = (event) => {
        const result = String(event.target?.result ?? '');
        remote('upload', { data: result })
          .then((data) => {
            setLoading(false);
            if (data.ok && data.pl_date) {
              updateData(data.pl_date);
              setActualDate(data.pl_date.substring(0, 10));
            } else if (data.error) {
              setErrorTxt(data.error);
            } else {
              setErrorTxt('Error uploading playlist');
            }
          });
      };
    },
    [updateData],
  );

  const uploadFileRef = useRef(uploadFile);
  uploadFileRef.current = uploadFile;

  const openfile = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const changefile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) uploadFile(file);
    },
    [uploadFile],
  );

  const handleDownloadPDF = useCallback(() => {
    if (mode === 'main') {
      const list = storage[actualDate];
      if (list) downloadPDF(actualDate, list);
      return;
    }
    const list = (mode === 'top100' ? top100Storage : top10Storage)[top100year];
    // During the countdown only export the positions already revealed on screen.
    const hidden = mode === 'top100' && countdownMode ? countdownNum : 0;
    if (list && list.length > hidden) downloadTopPDF(mode, top100year, list, hidden);
  }, [mode, storage, actualDate, top100Storage, top10Storage, top100year, countdownMode, countdownNum]);

  const deletePlaylist = useCallback((plDate: string, password: string) => {
    setLoading(true);
    remote('delete', { pl_date: plDate, password })
      .then((data) => {
        if (data.ok) {
          setStorage((prev) => {
            if (!(plDate in prev)) return prev;
            const next = { ...prev };
            delete next[plDate];
            return next;
          });
          const y = Number(yearOf(plDate));
          setTop100Storage((prev) => {
            if (!(y in prev)) return prev;
            const next = { ...prev };
            delete next[y];
            return next;
          });
          setTop10Storage((prev) => {
            if (!(y in prev)) return prev;
            const next = { ...prev };
            delete next[y];
            return next;
          });
          latest();
        } else if (data.error) {
          setErrorTxt(data.error);
        } else {
          setErrorTxt('Error deleting playlist');
        }
      })
      .finally(() => setLoading(false));
  }, [latest]);

  // --- side effects: drag/drop, touch ------------------------------------
  useEffect(() => {
    const body = document.body;
    const events = ['dragenter', 'dragover', 'dragleave', 'drop'] as const;
    const preventDefaults = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const highlight = () => {
      body.classList.add('pl-dragover-new');
      setDragover(true);
    };
    const unhighlight = () => {
      body.classList.remove('pl-dragover-new');
      setDragover(false);
    };
    const handleDrop = (e: DragEvent) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) uploadFileRef.current(file);
    };

    events.forEach((ev) => body.addEventListener(ev, preventDefaults));
    (['dragenter', 'dragover'] as const).forEach((ev) =>
      body.addEventListener(ev, highlight),
    );
    (['dragleave', 'drop'] as const).forEach((ev) =>
      body.addEventListener(ev, unhighlight),
    );
    body.addEventListener('drop', handleDrop);

    return () => {
      events.forEach((ev) => body.removeEventListener(ev, preventDefaults));
      (['dragenter', 'dragover'] as const).forEach((ev) =>
        body.removeEventListener(ev, highlight),
      );
      (['dragleave', 'drop'] as const).forEach((ev) =>
        body.removeEventListener(ev, unhighlight),
      );
      body.removeEventListener('drop', handleDrop);
    };
  }, []);

  // Touch swipe on the playlist content (port of initTouchEvents).
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    let xDown: number | null = null;
    let yDown: number | null = null;

    const onTouchStart = (e: TouchEvent) => {
      xDown = e.touches[0].clientX;
      yDown = e.touches[0].clientY;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (xDown == null || yDown == null) return;
      const xUp = e.touches[0].clientX;
      const yUp = e.touches[0].clientY;
      const xDiff = xDown - xUp;
      const yDiff = yDown - yUp;
      if (Math.abs(xDiff) > Math.abs(yDiff)) {
        moveRef.current(xDiff > 0 ? 'right' : 'left');
      }
      xDown = null;
      yDown = null;
    };

    el.addEventListener('touchstart', onTouchStart);
    el.addEventListener('touchmove', onTouchMove);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  // --- derived values for render ----------------------------------------
  const mainList = storage[actualDate];
  const yearList =
    mode === 'top100'
      ? top100Storage[top100year]
      : mode === 'top10artists'
        ? top10Storage[top100year]
        : undefined;

  return (
    <div className="main-block" id="playlist-app">
      <div className="header-title">Playlist</div>
      <div className="header">

        {mode === 'main' && (
          <label className="pl-latest menu-item">
            <input
              type="checkbox"
              checked={isLatest}
              onChange={(e) => handleLatestToggle(e.target.checked)}
            />
            <span>Latest</span>
          </label>
        )}

        <select
          className="pl-mode"
          value={mode}
          onChange={(e) => { setIsLatest(false); setMode(e.target.value as Mode); }}
        >
          <option value="main">Playlist</option>
          <option value="top100">Top 100</option>
          <option value="top10artists">Top 10</option>
        </select>

        <div className="date-block">
          <div className="pl-prev menu-item" onClick={() => move('left')} />
          {mode === 'main' && (
            <input
              type="date"
              id="calendar-date"
              className="pl_date"
              value={actualDate}
              onChange={(e) => { setIsLatest(false); setActualDate(e.target.value); }}
            />
          )}
          {(mode === 'top100' || mode === 'top10artists') && (
            // TODO: replace native <select> with a vue-select-equivalent
            // (e.g. react-select) if you need the exact original look.
            <select
              id="pl_year"
              value={top100year}
              onChange={(e) => setTop100Year(Number(e.target.value))}
            >
              {yearsArray.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          )}
          <div className="pl-next menu-item" onClick={() => move('right')} />
        </div>

        <div className="updown-items">
          <div className="pl-upload menu-item" title="Add playlist" onClick={openfile} />
          <div className="pl-download menu-item" title="Download PDF" onClick={handleDownloadPDF} />
          {mode === 'main' && (
            <div className="pl-delete menu-item" title="Delete playlist" onClick={() => setConfirmDelete(true)} />
          )}
        </div>

      </div>

      <div
        ref={contentRef}
        id="playlist-content"
        className={loading ? 'list pl-loading' : 'list'}
      >
        {dragover && <div className="pl-dragover" />}
        {countdownMode && (
          <div className="countdown-block">
            {countdownNum > 0 && (
              <button onClick={() => setCountdownNum((n) => n - 1)}>
                Show number {countdownNum}
              </button>
            )}
          </div>
        )}

        {!loading && mode === 'main' && mainList && mainList.length > 0 && (
          <Playlist list={mainList} />
        )}

        {!loading && mode === 'top100' && yearList && yearList.length > 0 &&
          yearList.map((item, index) => (
            <Song
              key={item.id ?? index}
              item={item}
              num={index}
              mode={mode}
              countdownMode={countdownMode}
              countdownNum={countdownNum}
            />
          ))}

        {!loading && mode === 'top10artists' && yearList && yearList.length > 0 &&
          yearList.map((item, index) => (
            <Song key={item.id ?? index} item={item} num={index} mode={mode} />
          ))}
      </div>

      <div className="app-version">Version {__APP_VERSION__}</div>

      <input
        type="file"
        id="pl_file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        onChange={changefile}
      />

      <Modal
        show={!!confirmDelete || !!errorTxt}
        confirmDelete={confirmDelete}
        errorTxt={errorTxt}
        actualDate={actualDate}
        onClose={() => {
          setConfirmDelete(false);
          setErrorTxt(false);
        }}
        onDelete={deletePlaylist}
      />
    </div>
  );
}
