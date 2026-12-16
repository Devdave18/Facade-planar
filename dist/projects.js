// Saves every project in this browser (IndexedDB) and opens it again.
// "projects" holds one record per project; "files" holds photos and pictures under
// "<project>/<photo>/<source or design id>", so large files are written only once.
const LAST_PROJECT = 'facade-planner-last-project';
const projectsDialog = document.querySelector('#projectsDialog');
const projectName = document.querySelector('#projectName');
let database = null;
let savedCopy = '';     // the project as last written, to skip saves that change nothing
let saveTimer = null;
let saveQueue = Promise.resolve();
let ready = false;      // nothing is saved until the last project has been opened

function newProject() {
  return { id: newId('project'), name: `House ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`, created: Date.now(), saved: null };
}
state.project = newProject();

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('facade-planner', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'id' });
      request.result.createObjectStore('files');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const result = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = transaction => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve;
  transaction.onabort = transaction.onerror = () => reject(transaction.error || transaction.reason || new Error('stopped'));
});
const filesOf = id => IDBKeyRange.bound(`${id}/`, `${id}/￿`);

function showSaveState(text, kind = '') {
  const label = document.querySelector('#saveState');
  label.className = `save-state ${kind}`;
  label.querySelector('b').textContent = text;
}

function projectRecord() {
  return {
    id: state.project.id,
    name: state.project.name,
    created: state.project.created,
    designs: state.designs,
    designId: state.designId,
    rates: state.rates,
    countAllViews: state.countAllViews,
    currentPhotoId: state.currentPhotoId,
    step: state.step,
    photos: state.photos.map(({ id, name, label, isSample, width, height, aspect, detectionStatus, detectionMessage, regions, measures, quantities, scale, looks }) => ({
      id, name, label, isSample, width, height, aspect, detectionStatus, detectionMessage, regions, measures, quantities, scale,
      looks: Object.fromEntries(Object.entries(looks).map(([design, { assignments, seed, render }]) => [design, {
        assignments, seed, render: render && { key: render.key, applied: render.applied }
      }]))
    }))
  };
}

// Every photo and picture of the open project, with the place it is stored.
function projectFiles() {
  return state.photos.flatMap(photo => [
    { key: `${state.project.id}/${photo.id}/source`, holder: photo, blob: photo.sourceBlob },
    ...Object.entries(photo.looks).filter(([, look]) => look.render).map(([design, look]) => ({ key: `${state.project.id}/${photo.id}/${design}`, holder: look.render, blob: look.render.blob }))
  ]);
}

async function writeProject() {
  const project = state.project;
  if (!ready || project.lost || (!state.photos.length && !project.saved)) return;
  const record = projectRecord();
  const text = JSON.stringify(record);
  const files = projectFiles();
  if (text === savedCopy && files.every(file => file.holder.stored)) return;
  showSaveState('Saving…', 'is-busy');
  try {
    if (!database) throw new Error('This browser does not allow storage');
    const transaction = database.transaction(['projects', 'files'], 'readwrite');
    const done = finished(transaction);
    done.catch(() => {});
    const stored = await result(transaction.objectStore('projects').get(project.id));
    if ((stored?.saved ?? null) !== project.saved) {
      transaction.abort();
      project.lost = true;
      showToast(stored ? 'This project was changed in another tab. Reload this page to continue' : 'This project was deleted in another tab');
      throw new Error(stored ? 'Open in another tab. Reload to continue' : 'Deleted in another tab');
    }
    const stamp = newId('save');
    transaction.objectStore('projects').put({ ...JSON.parse(text), saved: stamp, updated: Date.now() });
    const store = transaction.objectStore('files');
    const keep = new Set(files.map(file => file.key));
    files.filter(file => !file.holder.stored).forEach(file => store.put(file.blob, file.key));
    (await result(store.getAllKeys(filesOf(project.id)))).filter(key => !keep.has(key)).forEach(key => store.delete(key));
    await done;
    files.forEach(file => { file.holder.stored = true; });
    project.saved = stamp;
    if (project !== state.project) return;
    savedCopy = text;
    localStorage.setItem(LAST_PROJECT, project.id);
    showSaveState('Saved in this browser');
  } catch (error) {
    if (project === state.project) showSaveState(`Not saved: ${error.name === 'QuotaExceededError' ? 'this browser is out of space' : error.message}`, 'is-error');
  }
}

function saveNow() {
  clearTimeout(saveTimer);
  saveQueue = saveQueue.then(writeProject);
  return saveQueue;
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 500);
}

// Any click, drag or typed value may change the project; saves that change nothing are skipped.
['click', 'change', 'input', 'pointerup', 'submit'].forEach(type => document.addEventListener(type, saveSoon));
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

function showProject(step) {
  projectName.value = state.project.name;
  document.querySelector('#countAllViews').checked = state.countAllViews;
  state.previewMode = 'compare';
  state.compareWith = '';
  if (state.currentPhotoId) selectPhoto(state.currentPhotoId);
  else {
    surfaceRegions = [];
    renderPhotoNavigators();
  }
  renderDesignBar();
  goToStep(step);
}

// Saves the open project before it is closed. Asks first if it could not be saved.
async function canLeaveProject() {
  await saveNow();
  const unsaved = state.photos.length && document.querySelector('#saveState').classList.contains('is-error');
  return !unsaved || confirm('This project could not be saved. Leave it and lose the changes?');
}

function startProject() {
  state.photos.forEach(forgetPictures);
  const design = { id: newId('design'), name: 'Design A' };
  Object.assign(state, { project: newProject(), photos: [], currentPhotoId: null, designs: [design], designId: design.id, rates: sampleRates(), countAllViews: false });
  savedCopy = '';
  localStorage.removeItem(LAST_PROJECT);
  showSaveState('Nothing to save yet');
  showProject(1);
}

// The start page: an empty project, with the saved ones listed below the upload area.
async function goHome() {
  if (!ready || !await canLeaveProject()) return;
  if (state.photos.length || state.project.saved) startProject();
  else goToStep(1);
  await listProjects();
}

async function openProject(id) {
  const transaction = database.transaction(['projects', 'files']);
  const store = transaction.objectStore('files');
  const [record, keys, blobs] = await Promise.all([
    result(transaction.objectStore('projects').get(id)), result(store.getAllKeys(filesOf(id))), result(store.getAll(filesOf(id)))
  ]);
  if (!record) throw new Error('This project is no longer stored in this browser');
  const files = Object.fromEntries(keys.map((key, index) => [key, blobs[index]]));
  const photos = record.photos.map(saved => {
    const sourceBlob = files[`${id}/${saved.id}/source`];
    const photo = Object.assign(Object.create(photoBase), saved, { sourceBlob, url: URL.createObjectURL(sourceBlob), stored: true, looks: {} });
    Object.entries(saved.looks).forEach(([design, look]) => {
      const blob = files[`${id}/${saved.id}/${design}`];
      photo.looks[design] = { ...newLook(), ...look, render: look.render && blob ? { ...look.render, blob, url: URL.createObjectURL(blob), stored: true } : null };
    });
    return photo;
  });
  state.photos.forEach(forgetPictures);
  // Finishes added to the catalogue after the project was saved still need a rate.
  Object.assign(state, {
    project: { id, name: record.name, created: record.created, saved: record.saved }, photos, currentPhotoId: record.currentPhotoId,
    designs: record.designs, designId: record.designId, rates: { ...sampleRates(), ...record.rates }, countAllViews: record.countAllViews
  });
  localStorage.setItem(LAST_PROJECT, id);
  showSaveState('Saved in this browser');
  showProject(record.step);
  savedCopy = JSON.stringify(projectRecord());
  // Mapping that was cut off by closing the page starts again.
  photos.filter(photo => ['queued', 'detecting'].includes(photo.detectionStatus)).forEach(photo => {
    photo.detectionStatus = 'queued';
    detectPhoto(photo);
  });
}

async function deleteProject(id) {
  await saveQueue;
  const transaction = database.transaction(['projects', 'files'], 'readwrite');
  transaction.objectStore('projects').delete(id);
  transaction.objectStore('files').delete(filesOf(id));
  if (id === state.project.id) startProject();
  await finished(transaction);
}

let thumbnails = [];
async function listProjects() {
  thumbnails.forEach(url => URL.revokeObjectURL(url));
  thumbnails = [];
  const show = markup => document.querySelectorAll('.project-list').forEach(box => { box.innerHTML = markup; });
  if (!database) {
    show('<p class="project-empty">This browser does not allow storage, so projects cannot be kept.</p>');
    return;
  }
  const transaction = database.transaction(['projects', 'files']);
  const projects = (await result(transaction.objectStore('projects').getAll())).sort((a, b) => b.updated - a.updated);
  const covers = await Promise.all(projects.map(project => project.photos[0] && result(transaction.objectStore('files').get(`${project.id}/${project.photos[0].id}/source`))));
  const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;
  document.querySelector('#homeProjects').hidden = !projects.length;
  show(projects.map((project, index) => {
    const cover = covers[index] ? URL.createObjectURL(covers[index]) : '';
    if (cover) thumbnails.push(cover);
    const open = project.id === state.project.id;
    const date = new Date(project.updated).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    return `<div class="project-item ${open ? 'is-active' : ''}">${cover ? `<img src="${cover}" alt="">` : '<i></i>'}<div><strong>${escapeHtml(project.name)}</strong><small>${count(project.photos.length, 'photo')} · ${count(project.designs.length, 'design')} · ${date}</small></div>
      <button class="secondary-button" data-open-project="${project.id}" ${open ? 'disabled' : ''}>${open ? 'Open now' : 'Open'}</button><button class="text-button" data-delete-project="${project.id}" aria-label="Delete ${escapeHtml(project.name)}">Delete</button></div>`;
  }).join('') || '<p class="project-empty">No saved projects yet. A project is saved as soon as you add a photo.</p>');
}

document.querySelector('#projectsButton').addEventListener('click', async () => {
  await saveNow();
  await listProjects();
  projectsDialog.showModal();
});
document.querySelector('#newProject').addEventListener('click', async () => {
  if (!await canLeaveProject()) return;
  startProject();
  projectsDialog.close();
  await listProjects();
});
document.querySelector('#homeButton').addEventListener('click', goHome);
document.querySelectorAll('.project-list').forEach(box => box.addEventListener('click', async event => {
  const { openProject: open, deleteProject: remove } = event.target.dataset;
  try {
    if (open) {
      await saveNow();
      await openProject(open);
      projectsDialog.close();
    }
    if (remove && confirm('Delete this project with all its photos and designs? This cannot be undone.')) {
      await deleteProject(remove);
      await listProjects();
    }
  } catch (error) {
    showToast(error.message);
  }
}));
projectName.addEventListener('input', () => { state.project.name = projectName.value.trim() || 'Untitled project'; });
projectName.addEventListener('change', () => { projectName.value = state.project.name; renderEstimate(); });

// On a shared link the photos do travel to the server, so the privacy note must say so.
if (!['localhost', '127.0.0.1'].includes(location.hostname)) {
  document.querySelector('#privacyNote').innerHTML = '<strong>Your projects stay in your browser.</strong> Photos are sent to the server only to map and picture them, and are not kept there.';
}

(async () => {
  projectName.value = state.project.name;
  renderDesignBar();
  try {
    database = await openDatabase();
    const last = localStorage.getItem(LAST_PROJECT);
    if (last) await openProject(last);
    else await listProjects();
  } catch (error) {
    if (!database) showSaveState('Not saved: this browser does not allow storage', 'is-error');
    else localStorage.removeItem(LAST_PROJECT);
  }
  ready = true;
  saveSoon(); // in case a photo was added while the last project was loading
})();
