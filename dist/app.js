// Rates are planning placeholders in rupees; every one can be changed on the Estimate step.
// waste is a percentage. buy() turns the quantity including waste into what is ordered.
const catalog = [
  { name: 'Mineral paint', type: 'Exterior paint', label: 'Limestone Mist', color: '#d8d2c6', thumb: 'paint', unit: 'sq ft', rate: 42, labour: 18, waste: 5, buy: q => `${Math.ceil(q * 2 / 100)} L for 2 coats` },
  { name: 'Slate cladding', type: 'Natural stone', label: 'Charcoal Slate', color: '#655d50', thumb: 'slate', unit: 'sq ft', rate: 185, labour: 90, waste: 10, buy: q => `${Math.ceil(q)} sq ft of stone` },
  { name: 'Terracotta tiles', type: 'Facade tile, 12 × 6 in', label: 'Burnt Terracotta', color: '#a65d43', thumb: 'terracotta', unit: 'sq ft', rate: 156, labour: 65, waste: 10, buy: q => `${Math.ceil(q / 0.5)} tiles` },
  { name: 'Texture finish', type: 'Texture coating', label: 'Sandstone Grain', color: '#c9b695', thumb: 'texture', unit: 'sq ft', rate: 68, labour: 25, waste: 5, buy: q => `${Math.ceil(q * 0.19 / 25)} bags of 25 kg` },
  { name: 'Metal panels', type: 'Coated metal', label: 'Forest Bronze', color: '#374b46', thumb: 'metal', unit: 'sq ft', rate: 235, labour: 80, waste: 8, buy: q => `${Math.ceil(q / 32)} sheets of 8 × 4 ft` },
  { name: 'Porcelain tiles', type: 'Large tile, 4 × 2 ft', label: 'Cloud Concrete', color: '#a9a79f', thumb: 'porcelain', unit: 'sq ft', rate: 128, labour: 75, waste: 10, buy: q => `${Math.ceil(q / 8)} tiles` },
  { name: 'Metal railing', type: 'Steel bars', label: 'Matte Black', color: '#24282a', thumb: 'metal-rail', unit: 'running ft', rate: 1240, labour: 260, waste: 3, buy: q => `${Math.ceil(q)} ft of railing` },
  { name: 'Glass railing', type: 'Toughened glass', label: 'Clear Glass', color: '#cfdcdc', thumb: 'glass-rail', unit: 'running ft', rate: 1650, labour: 350, waste: 3, buy: q => `${Math.ceil(q / 4)} panels of 4 ft` }
];
const finishByName = Object.fromEntries(catalog.map(item => [item.name, item]));
const claddings = ['Mineral paint', 'Texture finish', 'Slate cladding', 'Terracotta tiles', 'Porcelain tiles', 'Metal panels'];
const allowedFinishes = {
  'windows-doors': ['Metal panels', 'Mineral paint'],
  gate: ['Metal panels', 'Mineral paint'],
  'roof-edge': ['Mineral paint', 'Metal panels', 'Terracotta tiles'],
  railing: ['Metal railing', 'Glass railing']
};
const suggestedFinishes = {
  'main-walls': 'Mineral paint', 'windows-doors': 'Metal panels', railing: 'Glass railing', balcony: 'Terracotta tiles', pillars: 'Slate cladding',
  parapet: 'Mineral paint', gate: 'Metal panels', 'roof-edge': 'Metal panels', 'boundary-wall': 'Texture finish'
};
// Only frames and door leaves are refinished, not the glass.
const FRAME_SHARE = 0.3;
const scaleNotes = {
  door: 'Based on a standard 7 ft door',
  window: 'Based on a typical 4.5 ft window',
  gate: 'Rough guess from the gate and house width',
  assumed: 'Rough guess: no door or window found',
  measured: 'Based on your measurement'
};

const newId = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const sampleRates = () => Object.fromEntries(catalog.map(item => [item.name, { rate: item.rate, labour: item.labour, waste: item.waste }]));
const firstDesign = { id: newId('design'), name: 'Design A' };

const state = {
  designs: [firstDesign],
  designId: firstDesign.id,
  previewMode: 'compare', // compare, full or designs
  compareWith: '',        // design shown on the other side of the divider; empty means the original photo
  step: 1,
  photos: [],
  currentPhotoId: null,
  editingMap: true,
  activeRegion: null,
  selectedSurface: null,
  countAllViews: false,
  measuring: null,
  rates: sampleRates()
};

const nextLabels = ['Check outlines', 'Choose materials', 'Compare result', 'See estimate', ''];
const panels = [...document.querySelectorAll('.panel')];
const steps = [...document.querySelectorAll('.step')];
const nextButton = document.querySelector('#nextButton');
const backButton = document.querySelector('#backButton');
const toast = document.querySelector('#toast');
const surfaceOverlay = document.querySelector('#surfaceOverlay');
const regionList = document.querySelector('#regionList');
const photoInput = document.querySelector('#photoInput');
const dropZone = document.querySelector('#dropZone');

let surfaceRegions = [];

const swatch = finish => `<i class="swatch" style="background-image:url(assets/materials/${finish.thumb}.jpg)"></i>`;

// All picture frames follow the shape of the photo.
function setStageShape(photo) {
  document.documentElement.style.setProperty('--photo-aspect', photo.aspect);
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('is-visible'), 2400);
}

function currentPhoto() {
  return state.photos.find(photo => photo.id === state.currentPhotoId) || null;
}

function viewLabel(index) {
  return ['Front view', 'Left view', 'Right view'][index] || `View ${index + 1}`;
}

// A photo, its outlines and its sizes are shared by all designs. What differs per design (finishes, picture) is kept in photo.looks and read through the photo as photo.assignments etc.
const newLook = () => ({
  assignments: {},   // surface id -> catalogue name; no entry means the surface stays as it is
  seed: 7,
  render: null,      // { blob, url, key, applied }
  rendering: false,
  renderError: '',
  pictureWanted: false
});
const photoBase = Object.defineProperties({}, Object.fromEntries(Object.keys(newLook()).map(field => [field, {
  get() { return lookOf(this)[field]; },
  set(value) { lookOf(this)[field] = value; }
}])));

function lookOf(photo) {
  const id = photo.lookId || state.designId;
  return photo.looks[id] ||= newLook();
}

// The same photo, fixed to one design even if the user switches to another.
function photoIn(photo, designId) {
  return Object.create(photo, { lookId: { value: designId } });
}

function everyLook(visit) {
  state.photos.forEach(photo => Object.keys(photo.looks).forEach(id => visit(photoIn(photo, id))));
}

function anyRendering() {
  return state.photos.some(photo => Object.values(photo.looks).some(look => look.rendering));
}

function currentDesign() {
  return state.designs.find(design => design.id === state.designId);
}

function makePhoto({ url, name, width = 1500, height = 1000, isSample = false, sourceBlob = null }) {
  return Object.assign(Object.create(photoBase), {
    id: newId('photo'),
    name,
    label: viewLabel(state.photos.length),
    url,
    width,
    height,
    aspect: width / height,
    isSample,
    sourceBlob,
    detectionStatus: 'queued',
    detectionMessage: 'Waiting to be checked',
    regions: [],
    looks: {},
    quantities: {},    // "surface id|unit" -> quantity typed by the user
    measures: {},      // surface id -> { share, length } measured from the outlines
    scale: null        // { feetAcross, source }
  });
}

function imageSize(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = reject;
    image.src = url;
  });
}

async function addFiles(files) {
  const valid = files.filter(file => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size <= 12 * 1024 * 1024);
  if (!valid.length) return showToast('Choose JPG, PNG or WebP images under 12 MB');
  const addedPhotos = [];
  for (const file of valid) {
    const url = URL.createObjectURL(file);
    try {
      const size = await imageSize(url);
      const photo = makePhoto({ url, name: file.name, sourceBlob: file, ...size });
      state.photos.push(photo);
      addedPhotos.push(photo);
    } catch {
      URL.revokeObjectURL(url);
    }
  }
  const skipped = files.length - addedPhotos.length;
  const skippedNote = `${skipped} file${skipped === 1 ? '' : 's'} skipped: use readable JPG, PNG or WebP images under 12 MB`;
  if (!addedPhotos.length) return showToast(skippedNote);
  selectPhoto(addedPhotos.at(-1).id);
  showToast(skipped ? skippedNote : `${addedPhotos.length} photo${addedPhotos.length === 1 ? '' : 's'} added`);
  if (state.step === 1) setTimeout(() => state.photos.includes(addedPhotos[0]) && goToStep(2), 450);
  addedPhotos.forEach(photo => detectPhoto(photo));
}

async function addSamplePhoto() {
  const existing = state.photos.find(photo => photo.isSample);
  if (existing) return selectPhoto(existing.id);
  const size = await imageSize('assets/house-before.png');
  const sourceBlob = await fetch('assets/house-before.png').then(response => response.blob());
  const photo = makePhoto({ url: 'assets/house-before.png', name: 'Sample property', isSample: true, sourceBlob, ...size });
  state.photos.push(photo);
  selectPhoto(photo.id);
  renderPhotoNavigators();
  showToast('Example house added');
  if (state.step === 1) setTimeout(() => state.photos.includes(photo) && goToStep(2), 350);
  detectPhoto(photo);
}

function isApproved(region) {
  return !region.needs_review || region.reviewed;
}

function designPayload(photo) {
  return {
    seed: photo.seed,
    width: photo.width,
    height: photo.height,
    surfaces: photo.regions.map(region => ({
      id: region.id,
      label: region.label,
      polygons: region.polygons,
      detected_polygons: region.detected_polygons,
      mask: region.mask,
      apply: isPainted(photo, region),
      finish: finishByName[photo.assignments[region.id]] || null
    }))
  };
}

function isPainted(photo, region) {
  return Boolean(region.included && photo.assignments[region.id] && isApproved(region));
}

async function measurePhoto(photo) {
  const ticket = photo.measureTicket = (photo.measureTicket || 0) + 1;
  try {
    const response = await fetch('/api/measure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(designPayload(photo)) });
    if (!response.ok) throw new Error();
    const payload = await response.json();
    if (ticket === photo.measureTicket) photo.measures = payload.surfaces;
    saveSoon();
  } catch {
    showToast('Sizes could not be updated. Check that the local service is running');
  }
}

function measuredQuantity(photo, region, unit) {
  const size = photo.measures[region.id];
  if (!size || !photo.scale) return 0;
  const across = photo.scale.feetAcross;
  if (unit === 'running ft') return size.length * across;
  const area = size.share * across * across * photo.height / photo.width;
  return region.id === 'windows-doors' ? area * FRAME_SHARE : area;
}

function sizeText(photo, region) {
  const size = photo.measures[region.id];
  if (!size || !photo.scale) return 'Not measured yet';
  if (region.id === 'railing') return `about ${Math.round(measuredQuantity(photo, region, 'running ft'))} ft long`;
  const area = size.share * photo.scale.feetAcross ** 2 * photo.height / photo.width;
  return `about ${Math.round(area).toLocaleString('en-IN')} sq ft`;
}

async function detectPhoto(photo) {
  if (!photo?.sourceBlob || photo.detectionStatus === 'detecting') return;
  photo.detectionStatus = 'detecting';
  Object.keys(photo.looks).forEach(id => clearRender(photoIn(photo, id)));
  photo.quantities = {};
  photo.detectionMessage = 'Finding walls, windows, balcony, gate and roof';
  photo.regions = [];
  photo.measures = {};
  if (photo.id === state.currentPhotoId) {
    surfaceRegions = photo.regions;
    state.activeRegion = null;
    state.selectedSurface = null;
  }
  renderPhotoNavigators();
  if (photo.id === state.currentPhotoId) renderSurfaceMap();

  const body = new FormData();
  let rejected = false;
  body.append('image', photo.sourceBlob, photo.name || 'property-view.jpg');
  try {
    const response = await fetch('/api/detect', { method: 'POST', body });
    const payload = await response.json().catch(() => ({}));
    if (payload.detail?.photo_problem) {
      rejected = true;
      throw new Error(payload.detail.photo_problem);
    }
    if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Local detector is not available');
    if (!Array.isArray(payload.regions) || !payload.regions.length) throw new Error('No facade regions were returned');

    photo.regions = payload.regions.map(region => ({ ...region, detected_polygons: structuredClone(region.polygons) }));
    if (photo.scale?.source !== 'measured') photo.scale = { feetAcross: payload.scale.feet_across, source: payload.scale.source };
    if (payload.image?.width && payload.image?.height) {
      photo.width = payload.image.width;
      photo.height = payload.image.height;
      photo.aspect = payload.image.width / payload.image.height;
    }
    Object.values(photo.looks).forEach(look => {
      look.assignments = Object.fromEntries(Object.entries(look.assignments).filter(([id]) => photo.regions.some(region => region.id === id)));
    });
    await measurePhoto(photo);
    photo.detectionStatus = 'ready';
    const toCheck = photo.regions.filter(region => !isApproved(region)).length;
    photo.detectionMessage = `${photo.regions.length} surfaces found${toCheck ? `, ${toCheck} to check` : ''}`;

    if (photo.id === state.currentPhotoId) {
      surfaceRegions = photo.regions;
      state.activeRegion = surfaceRegions[0].id;
      state.selectedSurface = surfaceRegions[0].id;
      setStageShape(photo);
      renderSurfaceMap();
      renderMaterialWorkspace();
      renderComparison();
      showToast('Outlines are ready. Please look them over');
    }
  } catch (error) {
    photo.detectionStatus = rejected ? 'rejected' : 'error';
    photo.detectionMessage = error instanceof TypeError ? 'The local service is not reachable. Start it and choose Detect again.' : error.message;
    if (photo.id === state.currentPhotoId) {
      renderSurfaceMap();
      showToast(rejected ? 'This photo cannot be used' : photo.detectionMessage);
    }
  }
  renderPhotoNavigators();
  saveSoon();
}

function goToStep(step) {
  state.step = Math.max(1, Math.min(5, step));
  if (state.step > 1 && !state.photos.length) addSamplePhoto();
  panels.forEach((panel, index) => panel.classList.toggle('is-active', index + 1 === state.step));
  steps.forEach((item, index) => {
    item.classList.toggle('is-active', index + 1 === state.step);
    item.classList.toggle('is-complete', index + 1 < state.step);
    item.querySelector(':scope > span:first-child').textContent = index + 1 < state.step ? '' : index + 1;
  });
  document.querySelector('#progressLabel').textContent = `Step ${state.step} of 5`;
  backButton.disabled = state.step === 1;
  nextButton.textContent = nextLabels[state.step - 1];
  nextButton.classList.toggle('is-last', state.step === 5);
  if (state.step === 2) renderSurfaceMap();
  if (state.step === 3) renderMaterialWorkspace();
  if (state.step === 4) renderComparison();
  if (state.step === 5) renderEstimate();
  if (state.step === 3 || state.step === 4) queuePicture(currentPhoto());
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

nextButton.addEventListener('click', () => goToStep(state.step + 1));
backButton.addEventListener('click', () => goToStep(state.step - 1));
steps.forEach((step, index) => step.addEventListener('click', () => goToStep(index + 1)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => goToStep(Number(button.dataset.go))));

photoInput.addEventListener('change', event => {
  addFiles([...event.target.files]);
  event.target.value = '';
});
['dragenter', 'dragover'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.add('is-dragging'); }));
['dragleave', 'drop'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.remove('is-dragging'); }));
dropZone.addEventListener('drop', event => addFiles([...event.dataTransfer.files]));
document.querySelector('#useSample').addEventListener('click', addSamplePhoto);

function renderPhotoNavigators() {
  const queue = document.querySelector('#photoQueue');
  queue.hidden = !state.photos.length;
  document.querySelector('#photoCount').textContent = `${state.photos.length} photo${state.photos.length === 1 ? '' : 's'}`;
  const statusLabel = photo => photo.detectionStatus === 'detecting' ? 'Mapping…' : photo.detectionStatus === 'queued' ? 'Waiting…' : photo.detectionStatus === 'rejected' ? 'Not usable' : photo.detectionStatus === 'error' ? 'Review needed' : `${photo.regions.length} surfaces`;
  const statusMark = photo => ['error', 'rejected'].includes(photo.detectionStatus) ? 'is-problem' : ['queued', 'detecting'].includes(photo.detectionStatus) ? 'is-busy' : '';
  document.querySelector('#photoCards').innerHTML = state.photos.map(photo => {
    const rejected = photo.detectionStatus === 'rejected';
    return `<div class="photo-slot"><button class="photo-card ${photo.id === state.currentPhotoId ? 'is-active' : ''} ${rejected ? 'is-rejected' : ''}" data-photo="${photo.id}"><img src="${photo.url}" alt="${photo.label}"><span><strong>${photo.label}</strong><small>${escapeHtml(photo.name)}</small><b>${statusLabel(photo)}</b></span></button><button class="photo-remove text-button" data-remove="${photo.id}" aria-label="Remove ${photo.label}">Remove</button>${rejected ? `<p>${escapeHtml(photo.detectionMessage)}</p>` : ''}</div>`;
  }).join('');
  const viewMarkup = state.photos.map(photo => `<button class="view-thumb ${photo.id === state.currentPhotoId ? 'is-active' : ''} ${statusMark(photo)}" data-photo="${photo.id}" aria-pressed="${photo.id === state.currentPhotoId}"><img src="${photo.url}" alt="">${photo.label.replace(' view', '')}</button>`).join('') + '<label class="view-add" for="photoInput">Add photo</label>';
  document.querySelector('#mapViews').innerHTML = viewMarkup;
  document.querySelector('#materialViews').innerHTML = viewMarkup;
}

['photoCards', 'mapViews', 'materialViews'].forEach(id => document.querySelector(`#${id}`).addEventListener('click', event => {
  const remove = event.target.closest('[data-remove]');
  if (remove) return removePhoto(remove.dataset.remove);
  const button = event.target.closest('[data-photo]');
  if (button) selectPhoto(button.dataset.photo);
}));

function forgetPictures(photo) {
  URL.revokeObjectURL(photo.url);
  Object.values(photo.looks).forEach(look => look.render && URL.revokeObjectURL(look.render.url));
}

function removePhoto(id) {
  const index = state.photos.findIndex(photo => photo.id === id);
  const photo = state.photos[index];
  if (!photo) return;
  const hasWork = Object.values(photo.looks).some(look => Object.keys(look.assignments).length);
  if (hasWork && !confirm(`Remove ${photo.label} with its outlines and finishes?`)) return;
  state.photos.splice(index, 1);
  state.photos.forEach((item, position) => { item.label = viewLabel(position); });
  forgetPictures(photo);
  if (state.photos.length) {
    selectPhoto(id === state.currentPhotoId ? state.photos[Math.max(0, index - 1)].id : state.currentPhotoId);
  } else {
    state.currentPhotoId = null;
    surfaceRegions = [];
    renderPhotoNavigators();
    goToStep(1);
  }
  saveSoon();
  showToast('Photo removed');
}

function selectPhoto(id) {
  const photo = state.photos.find(item => item.id === id);
  if (!photo) return;
  state.currentPhotoId = id;
  surfaceRegions = photo.regions;
  if (surfaceRegions.length) {
    if (!surfaceRegions.some(region => region.id === state.activeRegion)) state.activeRegion = surfaceRegions[0].id;
    if (!surfaceRegions.some(region => region.id === state.selectedSurface)) state.selectedSurface = surfaceRegions[0].id;
  } else {
    state.activeRegion = null;
    state.selectedSurface = null;
  }
  document.querySelectorAll('.surface-stage .project-image, .before-image, .after-image, .summary-photo .project-image').forEach(image => { image.src = photo.url; });
  document.querySelector('#materialPreviewImage').src = photo.url;
  setStageShape(photo);
  document.querySelector('#materialViewName').textContent = photo.label;
  renderPhotoNavigators();
  stopMeasuring();
  renderSurfaceMap();
  renderMaterialWorkspace();
  renderComparison();
  renderEstimate();
}

function polygonCenter(points) {
  const total = points.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1]], [0, 0]);
  return [total[0] / points.length, total[1] / points.length];
}

function renderSurfaceMap() {
  const photo = currentPhoto();
  if (!photo) return;
  surfaceOverlay.classList.toggle('is-editing', state.editingMap);
  surfaceOverlay.innerHTML = surfaceRegions.map(region => {
    const center = polygonCenter(region.polygons[0]);
    const polygons = region.polygons.map((points, polygonIndex) => {
      const handles = points.map((point, pointIndex) => `<ellipse class="region-handle" data-region="${region.id}" data-polygon="${polygonIndex}" data-point="${pointIndex}" cx="${point[0]}" cy="${point[1]}" rx="7" ry="${7 * photo.aspect}"></ellipse>`).join('');
      return `<polygon data-polygon="${polygonIndex}" points="${points.map(point => point.join(',')).join(' ')}"></polygon>${handles}`;
    }).join('');
    return `<g class="region-shape ${region.included ? '' : 'is-excluded'} ${state.activeRegion === region.id ? 'is-active' : ''}" data-region="${region.id}" style="--region-color:${region.color}">${polygons}<text class="region-label" transform="translate(${center[0]} ${center[1]}) scale(1 ${photo.aspect})">${escapeHtml(region.label)}</text></g>`;
  }).join('') + measureMarkup(photo);
  regionList.innerHTML = surfaceRegions.length
    ? surfaceRegions.map(region => `<button class="region-item ${state.activeRegion === region.id ? 'is-active' : ''}" data-region="${region.id}"><input type="checkbox" ${region.included ? 'checked' : ''} aria-label="Include ${escapeHtml(region.label)}"><i style="--region-color:${region.color}"></i><span>${escapeHtml(region.label)}<small>${isApproved(region) ? sizeText(photo, region) : 'Please check this outline'}</small></span></button>`).join('')
    : `<div class="region-empty"><strong>No surfaces yet</strong><span>${photo.detectionStatus === 'rejected' ? 'This photo cannot be mapped. Replace it with a clearer one.' : photo.detectionStatus === 'error' ? 'Choose Detect again, or add a surface yourself.' : 'The surfaces appear here when the photo has been checked.'}</span></div>`;
  document.querySelector('#surfaceCount').textContent = surfaceRegions.length ? `${surfaceRegions.length} surfaces` : 'Surfaces';
  const approved = surfaceRegions.filter(isApproved).length;
  document.querySelector('#scaleNote').textContent = photo.scale ? `${scaleNotes[photo.scale.source]}.` : '';
  document.querySelector('#mapProgress').textContent = surfaceRegions.length ? approved === surfaceRegions.length ? 'All checked' : `${surfaceRegions.length - approved} to check` : '';
  document.querySelector('#mapProgress').className = `badge ${approved === surfaceRegions.length ? 'is-done' : ''}`;
  const detectorStatus = document.querySelector('#detectorStatus');
  detectorStatus.className = `map-status is-${photo.detectionStatus}`;
  detectorStatus.innerHTML = `<i></i> ${photo.detectionStatus === 'rejected' ? 'Photo not usable' : escapeHtml(photo.detectionMessage)}`;
  const notice = document.querySelector('#detectionNotice');
  const waiting = ['queued', 'detecting'].includes(photo.detectionStatus);
  notice.hidden = photo.detectionStatus === 'ready' || (photo.detectionStatus === 'draft' && surfaceRegions.length);
  const rejectedPhoto = photo.detectionStatus === 'rejected';
  notice.classList.toggle('is-error', rejectedPhoto || photo.detectionStatus === 'error');
  document.querySelector('#removeRejected').hidden = !rejectedPhoto;
  notice.querySelector('strong').textContent = waiting ? 'Finding the surfaces' : rejectedPhoto ? 'Please use a better photo' : 'The surfaces could not be found';
  notice.querySelector('p').textContent = waiting
    ? 'This takes a few seconds. The outlines appear when it is done.'
    : photo.detectionMessage;
  document.querySelector('#editOutlines').disabled = !surfaceRegions.length;
  document.querySelector('.add-region').disabled = waiting || rejectedPhoto;
  document.querySelector('.map-help').hidden = Boolean(state.measuring) || !state.editingMap || !surfaceRegions.length;
}

function selectRegion(id) {
  state.activeRegion = id;
  const region = surfaceRegions.find(item => item.id === id);
  if (region) region.reviewed = true;
  renderSurfaceMap();
}

surfaceOverlay.addEventListener('click', event => {
  if (state.measuring) return addMeasurePoint(event);
  const group = event.target.closest('.region-shape');
  if (group) selectRegion(group.dataset.region);
});
regionList.addEventListener('click', event => {
  const item = event.target.closest('.region-item');
  if (!item) return;
  const region = surfaceRegions.find(entry => entry.id === item.dataset.region);
  if (event.target.matches('input')) region.included = event.target.checked;
  selectRegion(region.id);
});

let draggedPoint = null;
surfaceOverlay.addEventListener('pointerdown', event => {
  const handle = event.target.closest('.region-handle');
  if (!handle || !state.editingMap || state.measuring) return;
  draggedPoint = { region: handle.dataset.region, polygon: Number(handle.dataset.polygon), point: Number(handle.dataset.point), pointerId: event.pointerId };
  surfaceOverlay.setPointerCapture(event.pointerId);
  event.preventDefault();
});
surfaceOverlay.addEventListener('pointermove', event => {
  if (!draggedPoint || event.pointerId !== draggedPoint.pointerId) return;
  const bounds = surfaceOverlay.getBoundingClientRect();
  const x = Math.max(0, Math.min(1000, ((event.clientX - bounds.left) / bounds.width) * 1000));
  const y = Math.max(0, Math.min(1000, ((event.clientY - bounds.top) / bounds.height) * 1000));
  const region = surfaceRegions.find(entry => entry.id === draggedPoint.region);
  region.polygons[draggedPoint.polygon][draggedPoint.point] = [Math.round(x), Math.round(y)];
  region.reviewed = true;
  const group = surfaceOverlay.querySelector(`.region-shape[data-region="${draggedPoint.region}"]`);
  group.querySelector(`polygon[data-polygon="${draggedPoint.polygon}"]`).setAttribute('points', region.polygons[draggedPoint.polygon].map(point => point.join(',')).join(' '));
  const handle = group.querySelector(`.region-handle[data-polygon="${draggedPoint.polygon}"][data-point="${draggedPoint.point}"]`);
  handle.setAttribute('cx', x);
  handle.setAttribute('cy', y);
});
surfaceOverlay.addEventListener('pointerup', event => {
  if (!draggedPoint) return;
  surfaceOverlay.releasePointerCapture(event.pointerId);
  draggedPoint = null;
  const photo = currentPhoto();
  renderSurfaceMap();
  measurePhoto(photo).then(() => { if (photo.id === state.currentPhotoId) renderSurfaceMap(); });
  showToast('Outline and size updated');
});

document.querySelector('#editOutlines').addEventListener('click', event => {
  state.editingMap = !state.editingMap;
  event.currentTarget.classList.toggle('is-active', state.editingMap);
  event.currentTarget.setAttribute('aria-pressed', String(state.editingMap));
  document.querySelector('.map-help').hidden = !state.editingMap;
  renderSurfaceMap();
});
document.querySelector('#removeRejected').addEventListener('click', () => removePhoto(state.currentPhotoId));
document.querySelector('#resetMap').addEventListener('click', () => {
  const photo = currentPhoto();
  if (!photo) return;
  detectPhoto(photo);
  showToast('Finding the surfaces of this photo again');
});

// One known length on the photo sets the size of everything else.
const measureForm = document.querySelector('#measureForm');
const measureButton = document.querySelector('#addMeasurement');
const measureHint = document.querySelector('#measureHint');
const defaultMeasureHint = measureHint.textContent;

function stopMeasuring() {
  state.measuring = null;
  surfaceOverlay.classList.remove('is-measuring');
  measureForm.hidden = true;
  measureButton.hidden = false;
  measureHint.textContent = defaultMeasureHint;
}

function measureMarkup(photo) {
  const points = state.measuring?.points || (photo.scale?.source === 'measured' ? photo.scale.points : []);
  if (!points.length) return '';
  const line = points.length === 2 ? `<line class="measure-line" x1="${points[0][0]}" y1="${points[0][1]}" x2="${points[1][0]}" y2="${points[1][1]}"></line>` : '';
  return line + points.map(point => `<ellipse class="measure-point" cx="${point[0]}" cy="${point[1]}" rx="6" ry="${6 * photo.aspect}"></ellipse>`).join('');
}

function addMeasurePoint(event) {
  const points = state.measuring.points;
  if (points.length === 2) points.length = 0;
  const bounds = surfaceOverlay.getBoundingClientRect();
  points.push([(event.clientX - bounds.left) / bounds.width * 1000, (event.clientY - bounds.top) / bounds.height * 1000]);
  measureHint.textContent = points.length === 1 ? 'Now click the other end.' : 'Enter the real length between the two points.';
  measureForm.hidden = points.length !== 2;
  renderSurfaceMap();
  if (points.length === 2) measureForm.elements.feet.focus();
}

measureButton.addEventListener('click', () => {
  if (!currentPhoto()?.regions.length) return showToast('Wait until the surfaces are mapped');
  state.measuring = { points: [] };
  surfaceOverlay.classList.add('is-measuring');
  measureButton.hidden = true;
  measureHint.textContent = 'Click one end of something you know the size of, for example the top of a door.';
  renderSurfaceMap();
});
document.querySelector('#cancelMeasurement').addEventListener('click', () => { stopMeasuring(); renderSurfaceMap(); });
measureForm.addEventListener('submit', event => {
  event.preventDefault();
  const photo = currentPhoto();
  const feet = Number(measureForm.elements.feet.value);
  const [a, b] = state.measuring.points;
  const share = Math.hypot(b[0] - a[0], (b[1] - a[1]) * photo.height / photo.width) / 1000;
  if (!(feet > 0) || share < 0.01) return showToast('Mark a longer line and enter its length in feet');
  photo.scale = { feetAcross: feet / share, source: 'measured', points: [a, b] };
  photo.quantities = {};
  measureForm.reset();
  stopMeasuring();
  renderSurfaceMap();
  showToast('All sizes now follow your measurement');
});

document.querySelector('.add-region').addEventListener('click', () => {
  const photo = currentPhoto();
  if (!photo) return;
  const label = prompt('Name of the missing surface, for example side wall:');
  if (!label) return;
  const id = `custom-${Date.now()}`;
  photo.regions.push({ id, label, color: '#9a6f51', included: true, reviewed: true, polygons: [[[380,380],[620,380],[620,620],[380,620]]] });
  surfaceRegions = photo.regions;
  state.activeRegion = id;
  renderSurfaceMap();
  measurePhoto(photo).then(renderSurfaceMap);
  showToast('Surface added. Drag its points into place');
});

function patternMarkup(id, finish) {
  const color = finish.color;
  if (finish.name === 'Slate cladding') return `<pattern id="${id}" width="70" height="32" patternUnits="userSpaceOnUse"><rect width="70" height="32" fill="${color}"/><path d="M0 2h70M0 17h70M20 2v15M52 17v15" stroke="#ffffff" stroke-opacity=".32" stroke-width="3"/></pattern>`;
  if (finish.name === 'Terracotta tiles') return `<pattern id="${id}" width="48" height="48" patternUnits="userSpaceOnUse"><rect width="48" height="48" fill="${color}"/><path d="M24 0v48M0 24h48" stroke="#f4c2a6" stroke-opacity=".45" stroke-width="3"/></pattern>`;
  if (finish.name === 'Texture finish') return `<pattern id="${id}" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="22" height="22" fill="${color}"/><circle cx="5" cy="6" r="2" fill="#6d5a3f" fill-opacity=".3"/><circle cx="17" cy="16" r="1.6" fill="#fff" fill-opacity=".38"/></pattern>`;
  if (finish.name === 'Metal panels' || finish.name === 'Metal railing') return `<pattern id="${id}" width="38" height="38" patternUnits="userSpaceOnUse"><rect width="38" height="38" fill="${color}"/><path d="M4 0v38M30 0v38" stroke="#ffffff" stroke-opacity=".22" stroke-width="3"/></pattern>`;
  if (finish.name === 'Porcelain tiles') return `<pattern id="${id}" width="80" height="54" patternUnits="userSpaceOnUse"><rect width="80" height="54" fill="${color}"/><path d="M0 2h80M2 0v54" stroke="#ffffff" stroke-opacity=".38" stroke-width="3"/></pattern>`;
  return `<pattern id="${id}" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="${color}"/><circle cx="6" cy="7" r="1" fill="#fff" fill-opacity=".2"/></pattern>`;
}

// Quick color guide for finishes that are not in the realistic picture yet, plus the selected outline.
function renderFinishMap(targetId, showSelection) {
  const photo = currentPhoto();
  const target = document.querySelector(`#${targetId}`);
  if (!photo || !target) return;
  const waiting = photo.regions.filter(region => region.included && photo.assignments[region.id] && photo.render?.applied[region.id] !== regionKey(photo, region));
  const defs = waiting.map(region => patternMarkup(`${targetId}-${region.id}`, finishByName[photo.assignments[region.id]])).join('');
  const shape = (region, className, fill) => region.polygons.map(points => `<polygon class="${className}" points="${points.map(point => point.join(',')).join(' ')}" fill="${fill}"></polygon>`).join('');
  const selected = showSelection && photo.regions.find(region => region.id === state.selectedSurface);
  target.innerHTML = `<defs>${defs}</defs>${waiting.map(region => shape(region, 'finish-region', `url(#${targetId}-${region.id})`)).join('')}${selected ? shape(selected, 'finish-outline', 'none') : ''}`;
}

const materialGrid = document.querySelector('#materialGrid');
function renderSurfaceTabs() {
  const photo = currentPhoto();
  if (!photo) return;
  const usable = photo.regions.filter(region => region.included);
  if (usable.length && !usable.some(region => region.id === state.selectedSurface)) state.selectedSurface = usable[0].id;
  const region = usable.find(item => item.id === state.selectedSurface);
  const mark = item => {
    const finish = finishByName[photo.assignments[item.id]];
    return !isApproved(item) ? '<em class="badge">check</em>' : finish ? swatch(finish) : '';
  };
  document.querySelector('#materialSurfaceTabs').innerHTML = usable.map(item => `<button class="${item === region ? 'is-active' : ''}" data-surface="${item.id}" aria-pressed="${item === region}"><span>${escapeHtml(item.label)}</span>${mark(item)}</button>`).join('');

  const chosen = region && photo.assignments[region.id];
  const options = region ? (allowedFinishes[region.id] || claddings).map(name => finishByName[name]) : [];
  materialGrid.innerHTML = options.map(item => `<button class="material ${item.name === chosen ? 'is-selected' : ''}" data-material="${item.name}" aria-pressed="${item.name === chosen}"><img src="assets/materials/${item.thumb}.jpg" alt=""><strong>${item.label}</strong><small>${item.type}</small><em>₹${state.rates[item.name].rate.toLocaleString('en-IN')} per ${item.unit}</em></button>`).join('')
    + (region ? `<button class="keep-original ${chosen ? '' : 'is-selected'}" data-material="">Keep the original look</button>` : '');

  document.querySelector('#activeSurfaceName').textContent = region?.label || 'Surface';
  document.querySelector('#activeFinishName').textContent = chosen ? finishByName[chosen].label : 'As it is now';
  const check = document.querySelector('#outlineCheck');
  check.hidden = !region || isApproved(region);
  if (region) check.querySelector('p').textContent = `The outline for ${region.label.toLowerCase()} may not be exact. Check it before this surface is painted.`;
}

document.querySelector('#materialSurfaceTabs').addEventListener('click', event => {
  const tab = event.target.closest('[data-surface]');
  if (!tab) return;
  state.selectedSurface = tab.dataset.surface;
  renderMaterialWorkspace();
});

materialGrid.addEventListener('click', event => {
  const card = event.target.closest('[data-material]');
  const photo = currentPhoto();
  if (!card || !photo || !state.selectedSurface) return;
  setFinish(photo, state.selectedSurface, card.dataset.material);
  renderMaterialWorkspace();
  queuePicture(photo);
});

function setFinish(photo, surfaceId, name) {
  if (name) photo.assignments[surfaceId] = name;
  else delete photo.assignments[surfaceId];
}

document.querySelector('#approveOutline').addEventListener('click', () => {
  const photo = currentPhoto();
  photo.regions.find(region => region.id === state.selectedSurface).reviewed = true;
  renderMaterialWorkspace();
  queuePicture(photo);
});
document.querySelector('#fixOutline').addEventListener('click', () => {
  const id = state.selectedSurface;
  goToStep(2);
  selectRegion(id);
});
document.querySelector('#suggestFinishes').addEventListener('click', () => {
  const photo = currentPhoto();
  if (!photo?.regions.length) return showToast('Wait until the surfaces are mapped');
  photo.regions.filter(region => region.included && !photo.assignments[region.id] && suggestedFinishes[region.id])
    .forEach(region => setFinish(photo, region.id, suggestedFinishes[region.id]));
  renderMaterialWorkspace();
  queuePicture(photo);
});

function renderMaterialWorkspace() {
  const photo = currentPhoto();
  if (!photo) return;
  document.querySelector('#materialPreviewImage').src = photo.render?.url || photo.url;
  document.querySelector('#materialViewName').textContent = photo.label;
  renderPhotoNavigators();
  renderDesignBar();
  renderSurfaceTabs();
  renderFinishMap('materialFinishOverlay', true);
  renderAssignments();
  const stateLabel = document.querySelector('#pictureState');
  stateLabel.className = `picture-state ${photo.renderError ? 'is-error' : photo.rendering ? 'is-busy' : ''}`;
  stateLabel.innerHTML = `<i></i> ${escapeHtml(photo.renderError || (photo.rendering ? 'Updating the picture…' : photo.render && !isOutdated(photo) ? 'Picture is up to date' : 'Choose a finish to see it here'))}`;
}

function renderAssignments() {
  const photo = currentPhoto();
  if (!photo) return;
  const chosen = photo.regions.filter(region => region.included && photo.assignments[region.id]);
  document.querySelector('#selectedMaterials').innerHTML = chosen.map(region => {
    const finish = finishByName[photo.assignments[region.id]];
    return `<div>${swatch(finish)}<span><b>${escapeHtml(region.label)}</b>${finish.label}</span></div>`;
  }).join('') || '<p class="hint">No finishes chosen yet</p>';
  const used = [...new Set(chosen.map(region => photo.assignments[region.id]))];
  document.querySelector('#paletteSwatches').innerHTML = used.map(name => swatch(finishByName[name])).join('');
  document.querySelector('#paletteCount').textContent = used.length === 1 ? '1 finish' : `${used.length} finishes`;
}

function clearRender(photo) {
  if (photo.render) URL.revokeObjectURL(photo.render.url);
  photo.render = null;
  photo.renderError = '';
}

function regionKey(photo, region) {
  return JSON.stringify([photo.assignments[region.id], region.polygons]);
}

// Everything that changes the picture; when it differs from the last picture, that one is out of date.
function designKey(photo) {
  return JSON.stringify([photo.seed, photo.regions.map(region => [region.id, region.polygons, isPainted(photo, region) && photo.assignments[region.id]])]);
}

function isOutdated(photo) {
  return Boolean(photo.render) && photo.render.key !== designKey(photo);
}

// Waits a moment so several quick choices become one update.
function queuePicture(photo) {
  if (!photo) return;
  const target = photoIn(photo, state.designId);
  const waiting = queuePicture.target;
  clearTimeout(queuePicture.timer);
  queuePicture.target = target;
  queuePicture.timer = setTimeout(() => { queuePicture.target = null; createPicture(target); }, 800);
  // Switching photo or design must not drop the picture that was about to start.
  if (waiting && (waiting.id !== target.id || waiting.lookId !== target.lookId)) createPicture(waiting);
}

function renderComparison() {
  const photo = currentPhoto();
  if (!photo) return;
  const picture = photo.render;
  const outdated = isOutdated(photo);
  const overlay = document.querySelector('#comparisonFinishOverlay');
  renderDesignBar();
  renderPreviewMode();
  renderDesignGrid();
  const others = state.designs.filter(design => design.id !== state.designId && photo.looks[design.id]?.render);
  if (!others.some(design => design.id === state.compareWith)) state.compareWith = '';
  const choice = document.querySelector('#compareWith');
  choice.parentElement.hidden = !others.length || state.previewMode !== 'compare';
  choice.innerHTML = `<option value="">House today</option>${others.map(design => `<option value="${design.id}">${escapeHtml(design.name)}</option>`).join('')}`;
  choice.value = state.compareWith;
  document.querySelector('.before-tag').textContent = others.find(design => design.id === state.compareWith)?.name || 'House today';
  document.querySelector('.after-tag').textContent = currentDesign().name;
  document.querySelector('.before-image').src = state.compareWith ? photo.looks[state.compareWith].render.url : photo.url;
  document.querySelector('.after-image').src = picture ? picture.url : photo.url;
  overlay.style.display = picture ? 'none' : '';
  if (!picture) renderFinishMap('comparisonFinishOverlay', false);
  renderAssignments();

  const button = document.querySelector('#generateDesign');
  const busy = anyRendering();
  const ready = photo.regions.some(region => isPainted(photo, region));
  const unchecked = photo.regions.filter(region => region.included && photo.assignments[region.id] && !isApproved(region));
  button.disabled = busy || !ready || photo.detectionStatus === 'detecting';
  button.textContent = photo.rendering ? 'Creating picture…' : !picture ? 'Create realistic picture' : outdated ? 'Update picture' : 'Try another version';
  const upToDate = Boolean(picture) && !outdated;
  button.classList.toggle('primary-button', !upToDate);
  button.classList.toggle('secondary-button', upToDate);
  document.querySelector('#renderNotice').hidden = !photo.rendering;
  const save = document.querySelector('#savePicture');
  save.hidden = !picture || photo.rendering;
  if (picture) {
    save.href = picture.url;
    save.download = `${(photo.name || 'property').replace(/\.[^.]+$/, '')}-${currentDesign().name}.jpg`.replace(/[\\/:*?"<>|]/g, '-');
  }
  const status = document.querySelector('#renderStatus');
  status.classList.toggle('is-error', Boolean(photo.renderError));
  status.textContent = photo.renderError
    || (photo.rendering ? 'About 10 seconds for each changed surface. You can keep working on other steps.'
      : outdated ? 'The design has changed since this picture was made.'
      : unchecked.length ? `Not painted yet, because the outline needs a check: ${unchecked.map(region => region.label).join(', ')}.`
      : picture ? 'Picture made from your chosen finishes. Drag the divider to compare.'
      : ready ? 'The picture will be created from your chosen finishes.'
      : 'Choose a finish on the Materials step first.');
}

// photo must come from photoIn(), so the picture lands in the design it was made for.
async function createPicture(photo) {
  if (photo.detectionStatus !== 'ready' || !isOpen(photo)) return;
  if (anyRendering()) {
    photo.pictureWanted = true;
    return;
  }
  photo.pictureWanted = false;
  if (photo.render && !isOutdated(photo)) return;
  if (!photo.regions.some(region => isPainted(photo, region))) {
    clearRender(photo);
    refreshPicture(photo);
    return;
  }
  const key = designKey(photo);
  const applied = Object.fromEntries(photo.regions.filter(region => isPainted(photo, region)).map(region => [region.id, regionKey(photo, region)]));
  photo.rendering = true;
  photo.renderError = '';
  refreshPicture(photo);
  try {
    const body = new FormData();
    body.append('image', photo.sourceBlob, photo.name || 'property-view.jpg');
    body.append('design', JSON.stringify(designPayload(photo)));
    const response = await fetch('/api/render', { method: 'POST', body });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new Error(typeof problem.detail === 'string' ? problem.detail : 'The picture could not be created. Please try again.');
    }
    const blob = await response.blob();
    if (isOpen(photo)) {
      clearRender(photo);
      photo.render = { blob, url: URL.createObjectURL(blob), key, applied };
    }
  } catch (error) {
    if (isOpen(photo)) photo.renderError = error instanceof TypeError ? 'The local service is not reachable. Start it and try again.' : error.message;
  }
  if (isOpen(photo)) {
    photo.rendering = false;
    refreshPicture(photo);
    saveSoon();
  }
  let next = null;
  everyLook(item => { if (item.pictureWanted) next ||= item; });
  if (next) createPicture(next);
}

// False once the photo, its design or its project has been closed or removed.
function isOpen(photo) {
  return Object.hasOwn(photo.looks, photo.lookId) && state.designs.some(design => design.id === photo.lookId) && state.photos.some(item => item.id === photo.id);
}

function refreshPicture(photo) {
  if (photo.id === state.currentPhotoId) renderMaterialWorkspace();
  renderComparison();
  renderEstimate();
}

document.querySelector('#generateDesign').addEventListener('click', () => {
  const photo = currentPhoto();
  if (!photo) return;
  if (photo.render && !isOutdated(photo)) photo.seed += 1;
  createPicture(photoIn(photo, state.designId));
});

const compareRange = document.querySelector('#compareRange');
function updateCompare(value) {
  document.querySelector('#afterWrap').style.setProperty('--cut', `${value}%`);
  document.querySelector('#compareLine').style.left = `${value}%`;
}
compareRange.addEventListener('input', event => updateCompare(event.target.value));
document.querySelector('#previewModes').addEventListener('click', event => {
  const button = event.target.closest('[data-mode]');
  if (!button) return;
  state.previewMode = button.dataset.mode;
  compareRange.value = state.previewMode === 'full' ? 100 : 52;
  updateCompare(compareRange.value);
  renderComparison();
});
document.querySelector('#compareWith').addEventListener('change', event => {
  state.compareWith = event.target.value;
  renderComparison();
});

function renderPreviewMode() {
  const grid = state.previewMode === 'designs';
  document.querySelectorAll('#previewModes [data-mode]').forEach(button => {
    button.classList.toggle('is-active', button.dataset.mode === state.previewMode);
    button.setAttribute('aria-pressed', String(button.dataset.mode === state.previewMode));
  });
  document.querySelector('#previewLayout').classList.toggle('is-away', grid);
  document.querySelector('#designGrid').hidden = !grid;
}

const formatCurrency = value => `₹${Math.round(value).toLocaleString('en-IN')}`;
const costRows = document.querySelector('#costRows');

function orderText(region, finish, quantity) {
  // Gates, frames and doors are made or coated to size, not cut from whole sheets.
  if (finish.name === 'Metal panels' && ['gate', 'windows-doors'].includes(region.id)) return `${Math.ceil(quantity)} sq ft of metalwork`;
  return finish.buy(quantity);
}

function estimateLines(designId = state.designId) {
  const photos = state.countAllViews ? state.photos : [currentPhoto()].filter(Boolean);
  return photos.map(photo => photoIn(photo, designId)).flatMap(photo => photo.regions.filter(region => region.included && photo.assignments[region.id]).map(region => {
    const finish = finishByName[photo.assignments[region.id]];
    const rates = state.rates[finish.name];
    const measured = measuredQuantity(photo, region, finish.unit);
    const quantityKey = `${region.id}|${finish.unit}`;
    const quantity = photo.quantities[quantityKey] ?? Math.round(measured);
    const material = quantity * rates.rate;
    return {
      photo, region, finish, rates, quantity, quantityKey,
      typed: quantityKey in photo.quantities,
      order: orderText(region, finish, quantity * (1 + rates.waste / 100)),
      material,
      waste: material * rates.waste / 100,
      labour: quantity * rates.labour
    };
  }));
}

function designTotal(designId) {
  return estimateLines(designId).reduce((total, line) => total + line.material + line.waste + line.labour, 0);
}

function finishesUsed(photo) {
  return [...new Set(photo.regions.filter(region => region.included && photo.assignments[region.id]).map(region => photo.assignments[region.id]))].map(name => finishByName[name]);
}

function finishChips(photo) {
  const used = finishesUsed(photo);
  return used.length ? `<span class="swatch-stack">${used.map(swatch).join('')}</span><span>${used.map(finish => finish.label).join(', ')}</span>` : '<span>No finishes chosen yet</span>';
}

function renderDesignBar() {
  const copyable = Boolean(state.photos.length);
  const markup = `<div class="design-tabs" role="group" aria-label="Designs of this house">${state.designs.map(design => `<button class="${design.id === state.designId ? 'is-active' : ''}" data-design="${design.id}" aria-pressed="${design.id === state.designId}">${escapeHtml(design.name)}</button>`).join('')}</div>
    <div class="design-actions"><button data-action="copy" ${copyable ? '' : 'disabled'}>Copy this design</button><button data-action="blank">New design</button><button data-action="rename">Rename</button>${state.designs.length > 1 ? '<button data-action="delete">Delete</button>' : ''}</div>`;
  document.querySelectorAll('.design-bar').forEach(bar => { bar.innerHTML = markup; });
}

document.querySelectorAll('.design-bar').forEach(bar => bar.addEventListener('click', event => {
  const tab = event.target.closest('[data-design]');
  if (tab) return selectDesign(tab.dataset.design);
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'copy') addDesign(true);
  if (action === 'blank') addDesign(false);
  if (action === 'rename') renameDesign();
  if (action === 'delete') deleteDesign();
}));

function selectDesign(id) {
  state.designId = id;
  showDesign();
}

function showDesign() {
  renderMaterialWorkspace();
  renderComparison();
  renderEstimate();
  if (state.step === 3 || state.step === 4) queuePicture(currentPhoto());
  saveSoon();
}

function addDesign(copy) {
  const names = state.designs.map(design => design.name);
  let number = 0;
  let name;
  do name = `Design ${number < 26 ? String.fromCharCode(65 + number) : number + 1}`; while (names.includes(name) && ++number);
  const design = { id: newId('design'), name };
  if (copy) {
    state.photos.forEach(photo => {
      const { assignments, seed, render } = lookOf(photo);
      photo.looks[design.id] = {
        ...newLook(), seed, assignments: { ...assignments },
        render: render && { blob: render.blob, url: URL.createObjectURL(render.blob), key: render.key, applied: { ...render.applied } }
      };
    });
  }
  state.designs.push(design);
  const from = currentDesign().name;
  selectDesign(design.id);
  showToast(copy ? `${name} starts as a copy of ${from}` : `${name} starts with the original look`);
}

function renameDesign() {
  const design = currentDesign();
  const name = prompt('Name of this design:', design.name)?.trim().slice(0, 40);
  if (!name) return;
  design.name = name;
  showDesign();
}

function deleteDesign() {
  const design = currentDesign();
  if (state.designs.length < 2 || !confirm(`Delete ${design.name}? Its finishes and pictures will be removed.`)) return;
  const index = state.designs.indexOf(design);
  state.designs.splice(index, 1);
  state.photos.forEach(photo => {
    if (photo.looks[design.id]?.render) URL.revokeObjectURL(photo.looks[design.id].render.url);
    delete photo.looks[design.id];
  });
  selectDesign(state.designs[Math.max(0, index - 1)].id);
}

// Every design of the current photo next to each other, with its picture and cost.
function renderDesignGrid() {
  const photo = currentPhoto();
  const grid = document.querySelector('#designGrid');
  if (!photo || state.previewMode !== 'designs') return;
  const busy = anyRendering();
  const ratio = `style="aspect-ratio:${photo.aspect}"`;
  grid.innerHTML = `<article class="design-card"><img src="${photo.url}" alt="House today" ${ratio}><div><h3>House today</h3><p class="design-note">Original photo</p></div></article>` + state.designs.map(design => {
    const view = photoIn(photo, design.id);
    const paintable = view.regions.some(region => isPainted(view, region));
    const stale = paintable && (!view.render || isOutdated(view));
    const note = view.renderError || (view.rendering ? 'Creating the picture…' : view.pictureWanted ? 'Waiting for its turn…' : !paintable ? 'Choose finishes to see this design' : !view.render ? 'No picture yet' : stale ? 'Changed since this picture was made' : '');
    return `<article class="design-card ${design.id === state.designId ? 'is-active' : ''}"><img class="${view.render ? '' : 'is-plain'}" src="${view.render?.url || photo.url}" alt="${escapeHtml(design.name)}" ${ratio}>
      <div><h3>${escapeHtml(design.name)}</h3><strong>${formatCurrency(designTotal(design.id))}</strong></div>
      <div class="finish-chips">${finishChips(view)}</div>${note ? `<p class="design-note">${escapeHtml(note)}</p>` : ''}
      <div class="design-card-actions"><button class="secondary-button" data-open="${design.id}">${design.id === state.designId ? 'View' : 'Open'}</button>${stale && !view.rendering && !view.pictureWanted ? `<button class="secondary-button" data-create="${design.id}">${busy ? 'Create next' : 'Create picture'}</button>` : ''}</div></article>`;
  }).join('');
}

document.querySelector('#designGrid').addEventListener('click', event => {
  const { open, create } = event.target.dataset;
  if (create) {
    createPicture(photoIn(currentPhoto(), create));
    renderDesignGrid();
  }
  if (open) {
    state.previewMode = 'compare';
    updateCompare(compareRange.value = 52);
    selectDesign(open);
  }
});

function renderDesignTotals() {
  const photo = currentPhoto();
  const box = document.querySelector('#designTotals');
  box.hidden = state.designs.length < 2;
  if (box.hidden) return;
  const current = designTotal(state.designId);
  document.querySelector('#designTotalRows').innerHTML = state.designs.map(design => {
    const total = designTotal(design.id);
    const gap = total - current;
    const difference = design.id === state.designId ? 'This design' : Math.round(gap) === 0 ? 'Same cost' : `${formatCurrency(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'}`;
    return `<div class="design-total-row"><b>${escapeHtml(design.name)}</b><span class="finish-chips">${finishChips(photoIn(photo, design.id))}</span><small>${difference}</small><strong>${formatCurrency(total)}</strong></div>`;
  }).join('');
}

function renderEstimate() {
  const photo = currentPhoto();
  if (!photo) return;
  renderDesignBar();
  document.querySelector('#reportProject').textContent = state.project.name;
  document.querySelector('#reportDesign').textContent = `${currentDesign().name} · ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const lines = estimateLines();
  costRows.innerHTML = lines.map((line, index) => {
    const view = state.countAllViews ? `${line.photo.label}, ` : '';
    const note = (line.region.id === 'windows-doors' ? ', frames and doors only' : '') + (isApproved(line.region) ? '' : ', outline not checked yet');
    const field = (name, value, label) => `<input type="number" min="0" step="any" data-line="${index}" data-field="${name}" value="${value}" aria-label="${label} for ${escapeHtml(line.region.label)}">`;
    return `<div class="cost-row" role="row"><span class="cost-name">${swatch(line.finish)}<span><b>${escapeHtml(line.region.label)}</b><small>${view}${line.finish.label}${note}</small></span></span>
      <label class="cost-field ${line.typed ? 'is-typed' : ''}" data-label="Quantity">${field('quantity', line.quantity, 'Quantity')}<em>${line.finish.unit === 'running ft' ? 'ft' : line.finish.unit}</em></label>
      <span class="cost-order" data-out="order" data-label="To buy">${line.order}</span>
      <label class="cost-field" data-label="Material ₹">${field('rate', line.rates.rate, 'Material rate')}</label>
      <label class="cost-field" data-label="Labour ₹">${field('labour', line.rates.labour, 'Labour rate')}</label>
      <strong data-out="total"></strong></div>`;
  }).join('') || '<p class="cost-empty">Choose finishes on the Materials step to see quantities and costs.</p>';
  updateTotals(lines);

  document.querySelector('#summaryView').textContent = state.countAllViews ? `${state.photos.length} photos` : photo.label;
  document.querySelector('#beforeReport').src = photo.url;
  document.querySelector('#afterReport').src = photo.render?.url || photo.url;
  document.querySelector('.summary-photo .project-image').src = photo.render?.url || photo.url;
  const note = document.querySelector('#reportPictureNote');
  note.textContent = !photo.render ? 'No realistic picture has been made yet.' : isOutdated(photo) ? 'The design changed after this picture was made.' : '';
  document.querySelector('#allViewsToggle').hidden = state.photos.length < 2;
  const sources = [...new Set((state.countAllViews ? state.photos : [photo]).map(item => item.scale?.source).filter(Boolean))];
  document.querySelector('#summaryScale').textContent = sources.map(source => scaleNotes[source]).join('. ') || 'Not measured yet';
}

function updateTotals(lines) {
  const sum = key => lines.reduce((total, line) => total + line[key], 0);
  [...costRows.querySelectorAll('.cost-row')].forEach((row, index) => {
    const line = lines[index];
    row.querySelector('[data-out="total"]').textContent = formatCurrency(line.material + line.waste + line.labour);
    row.querySelector('[data-out="order"]').textContent = line.order;
  });
  document.querySelector('#materialSubtotal').textContent = formatCurrency(sum('material'));
  document.querySelector('#wastageTotal').textContent = formatCurrency(sum('waste'));
  document.querySelector('#labourTotal').textContent = formatCurrency(sum('labour'));
  document.querySelector('#grandTotal').textContent = formatCurrency(sum('material') + sum('waste') + sum('labour'));
  const total = sum('material') + sum('waste') + sum('labour');
  ['material', 'waste', 'labour'].forEach((key, index) => {
    document.querySelector('#costSplit').children[index].style.width = `${total ? sum(key) / total * 100 : 0}%`;
  });
  const area = lines.filter(line => line.finish.unit === 'sq ft').reduce((total, line) => total + line.quantity, 0);
  document.querySelector('#summaryArea').textContent = `${Math.round(area).toLocaleString('en-IN')} sq ft`;
  document.querySelector('#summaryFinishes').textContent = new Set(lines.map(line => line.finish.name)).size;
  renderDesignTotals();
}

costRows.addEventListener('input', event => {
  const { line: index, field } = event.target.dataset;
  const line = estimateLines()[index];
  const value = Number(event.target.value);
  if (!line || event.target.value === '' || !(value >= 0)) return;
  if (field === 'quantity') line.photo.quantities[line.quantityKey] = value;
  else line.rates[field] = value;
  updateTotals(estimateLines());
});
costRows.addEventListener('change', renderEstimate); // same finish on other rows, or an emptied field
document.querySelector('#resetRates').addEventListener('click', () => {
  state.rates = sampleRates();
  state.photos.forEach(photo => { photo.quantities = {}; });
  renderEstimate();
  showToast('Measured quantities and sample rates restored');
});
document.querySelector('#countAllViews').addEventListener('change', event => {
  state.countAllViews = event.target.checked;
  renderEstimate();
});
document.querySelector('#downloadReport').addEventListener('click', () => { showToast('Opening print-ready project report'); setTimeout(() => window.print(), 350); });

const dialog = document.querySelector('#guidanceDialog');
document.querySelector('#helpButton').addEventListener('click', () => dialog.showModal());
document.querySelectorAll('dialog').forEach(item => {
  item.querySelector('.dialog-close').addEventListener('click', () => item.close());
  item.addEventListener('click', event => { if (event.target === item) item.close(); });
});
