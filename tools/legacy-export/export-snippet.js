// Dinopardy-Export: im alten Dinopardy in die Konsole der Entwicklertools einfügen, und zwar im
// Browser, in dem das Quiz gebaut wurde. Lädt dinopardy-export.json herunter (Kategorien,
// Fragen, Antworten, Bilder und MP3s); am alten Quiz ändert sich nichts.
(async () => {
  const read = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  };
  const dataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  // Die MP3s aus IndexedDB. Eine Datenbank, die es nicht gibt, würde beim Öffnen angelegt,
  // deshalb wird das dann abgebrochen.
  const readAudio = () =>
    new Promise((resolve) => {
      const blobs = {};
      const done = () => resolve(blobs);
      let request;
      try {
        request = indexedDB.open('quiz-board');
      } catch {
        return done();
      }
      request.onupgradeneeded = () => request.transaction.abort();
      request.onerror = done;
      request.onsuccess = () => {
        const db = request.result;
        const finish = () => {
          db.close();
          done();
        };
        if (!db.objectStoreNames.contains('audio')) return finish();
        const tx = db.transaction('audio', 'readonly');
        tx.objectStore('audio').openCursor().onsuccess = (event) => {
          const cursor = event.target.result;
          if (!cursor) return;
          if (cursor.value instanceof Blob) blobs[String(cursor.key)] = cursor.value;
          cursor.continue();
        };
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      };
    });

  const data = read('quiz-board-data');
  const images = read('quiz-board-images');
  const audio = {};
  for (const [key, blob] of Object.entries(await readAudio())) audio[key] = await dataUrl(blob);

  const values = (map) => Object.values(Object(map));
  const boards = data && Array.isArray(data.boards) ? data.boards : data ? [data] : [];
  const imageMaps = images && Array.isArray(images.boards) ? images.boards : images ? [images] : [];
  const questions = boards
    .flatMap((board) => values(board && board.q))
    .filter((q) => typeof q === 'string' && q.trim() !== '').length;
  const pictures = imageMaps.flatMap(values).filter(Boolean).length;
  const mp3s = Object.keys(audio).length;
  if (!data && !images && mp3s === 0) {
    console.warn(
      'Dinopardy-Export: Hier ist kein Quiz gespeichert. Öffne das alte Dinopardy in dem Browser, in dem du das Quiz gebaut hast, und füge das Skript dort ein.',
    );
    return;
  }

  const file = {
    format: 'dinopardy-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    data,
    images,
    audio,
  };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  link.download = 'dinopardy-export.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  console.log(
    `Dinopardy-Export fertig: ${questions} Fragen, ${pictures} Bilder, ${mp3s} MP3s. Die Datei dinopardy-export.json liegt in deinem Download-Ordner.`,
  );
})();
