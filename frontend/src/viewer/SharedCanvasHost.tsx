import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ElementItem, LevelItem, Project } from '../api/types';
import {
  useWorkstationStore,
  type BackgroundMode,
  type DetailLevel,
  type ElevationDir,
  type VisualStyle,
} from '../stores/useWorkstationStore';
import { ensureBvhPatched } from './bvhSetup';
import { ensureCanonicalStructureSlabs, isRoofSlabElement } from './buildDraftUtils';
import { computeBuildingMeasurements } from './buildingMeasurements';
import {
  CATEGORY_COLORS,
  STATUS_COLORS,
  disposeElementGeometryCache,
  getElementGeometry,
} from './geometryBuilders';
import { snapIntersectionPoint, computePolygonArea } from './snapUtils';
import { computeSunPosition } from './sunMath';

ensureBvhPatched();

export interface ViewportPaneSpec {
  paneId: string;
  element: HTMLElement;
  mode: '3d' | 'plan' | 'section' | 'elevation' | 'bim-only' | 'scan-only';
  styleOverride?: VisualStyle;
  onCameraOrientation?: (yaw: number, pitch: number) => void;
  onMeasureReadout?: (text: string | null) => void;
  onMarqueeRect?: (
    rect: { x: number; y: number; w: number; h: number; crossing: boolean } | null
  ) => void;
}

interface PaneRuntime {
  spec: ViewportPaneSpec;
  target: THREE.Vector3;
  yaw: number;
  pitch: number;
  distance: number;
  orthoHalfH: number;
  perspCam: THREE.PerspectiveCamera;
  orthoCam: THREE.OrthographicCamera;
  measurePts: THREE.Vector3[];
}

const paneRegistry = new Map<string, PaneRuntime>();
let globalCanvasRef: HTMLCanvasElement | null = null;
let lastValidSnapshot: string | null = null;
let activeFitCenterY = 6;
let activeFitDistance = 32;
let activeFitOrthoH = 14;

interface InstancedBatch {
  mesh: THREE.InstancedMesh;
  category: string;
  elements: ElementItem[];
  lastStyleKey: string;
}

interface PickRecord {
  id: string;
  name: string;
  category: string;
  px: number;
  py: number;
  pz: number;
  dx: number;
  dy: number;
  dz: number;
}

const _tmpMatrix = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpPos = new THREE.Vector3();
const _tmpScale = new THREE.Vector3();
const _tmpColor = new THREE.Color();

export function captureSharedViewportSnapshot(): string | null {
  if (globalCanvasRef && paneRegistry.size > 0) {
    try {
      const snap = globalCanvasRef.toDataURL('image/png');
      lastValidSnapshot = snap;
      return snap;
    } catch {
      return lastValidSnapshot;
    }
  }
  return lastValidSnapshot;
}

export function applyPanePreset(
  paneId: string,
  preset: string,
  sceneCenterY = activeFitCenterY
): void {
  const rt = paneRegistry.get(paneId);
  if (!rt) return;
  rt.target.set(0, sceneCenterY, 0);
  rt.distance = activeFitDistance;
  rt.orthoHalfH = activeFitOrthoH;
  if (preset === 'Top') {
    rt.yaw = 0.001;
    rt.pitch = 1.54;
  } else if (preset === 'Bottom') {
    rt.yaw = 0.001;
    rt.pitch = -1.54;
  } else if (preset === 'Front') {
    rt.yaw = 0;
    rt.pitch = 0.05;
  } else if (preset === 'Back') {
    rt.yaw = Math.PI;
    rt.pitch = 0.05;
  } else if (preset === 'Right') {
    rt.yaw = Math.PI / 2;
    rt.pitch = 0.05;
  } else if (preset === 'Left') {
    rt.yaw = -Math.PI / 2;
    rt.pitch = 0.05;
  } else {
    rt.yaw = 0.72;
    rt.pitch = 0.52;
  }
  rt.spec.onCameraOrientation?.(rt.yaw, rt.pitch);
}

export function clearPaneMeasurement(paneId: string): void {
  const rt = paneRegistry.get(paneId);
  if (!rt) return;
  rt.measurePts = [];
  rt.spec.onMeasureReadout?.(null);
}

export function zoomPane(paneId: string, factor: number): void {
  const rt = paneRegistry.get(paneId);
  if (!rt) return;
  rt.distance = Math.max(4, Math.min(260, rt.distance * factor));
  rt.orthoHalfH = Math.max(2, Math.min(180, rt.orthoHalfH * factor));
}

export function registerViewportPane(spec: ViewportPaneSpec): () => void {
  const perspCam = new THREE.PerspectiveCamera(45, 1, 0.1, 600);
  const orthoCam = new THREE.OrthographicCamera(-15, 15, 15, -15, 0.1, 600);
  const rt: PaneRuntime = {
    spec,
    target: new THREE.Vector3(0, activeFitCenterY, 0),
    yaw: spec.mode === 'plan' ? 0.001 : 0.72,
    pitch:
      spec.mode === 'plan'
        ? 1.55
        : spec.mode === 'section' || spec.mode === 'elevation'
          ? 0.04
          : 0.52,
    distance: activeFitDistance,
    orthoHalfH: activeFitOrthoH,
    perspCam,
    orthoCam,
    measurePts: [],
  };
  paneRegistry.set(spec.paneId, rt);
  spec.onCameraOrientation?.(rt.yaw, rt.pitch);

  return () => {
    paneRegistry.delete(spec.paneId);
  };
}

function makeTextSprite(text: string, color = '#94a3b8'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fillRect(8, 12, 240, 40);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 12, 240, 40);
  ctx.fillStyle = color;
  ctx.font = '700 22px Calibri, Carlito, "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.2, 0.8, 1);
  return sprite;
}

function makeSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(260, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x0ea5e9) },
      bottomColor: { value: new THREE.Color(0xede9dc) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        float t = clamp(h * 0.8 + 0.2, 0.0, 1.0);
        gl_FragColor = vec4(mix(bottomColor, topColor, pow(t, 0.65)), 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

interface SharedCanvasHostProps {
  project: Project | null;
  levels: LevelItem[];
  elements: ElementItem[];
  hostRef: React.RefObject<HTMLDivElement | null>;
}

export function SharedCanvasHost({ project, levels, elements, hostRef }: SharedCanvasHostProps) {
  const normalizedElements = useMemo(
    () => ensureCanonicalStructureSlabs(elements, project, levels),
    [elements, project, levels]
  );
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(useWorkstationStore.getState());
  const sceneObjectsRef = useRef<{
    scene: THREE.Scene;
    modelGroup: THREE.Group;
    edgesGroup: THREE.Group;
    gridGroup: THREE.Group;
    landGroup: THREE.Group;
    treesGroup: THREE.Group;
    sectionGroup: THREE.Group;
    pointCloudGroup: THREE.Group;
    measureGroup: THREE.Group;
    dimensionsGroup: THREE.Group;
    skyDome: THREE.Mesh;
    sunLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    interiorGlowLight: THREE.PointLight;
    elementMeshes: Map<string, THREE.Mesh>;
    instancedBatches: InstancedBatch[];
    pickRecords: Map<string, PickRecord>;
    sectionHandles: THREE.Mesh[];
    clipPlanes: THREE.Plane[];
    modelCenterY: number;
    renderedChunkHead: Float32Array | null;
    renderedChunkCount: number;
  } | null>(null);

  useEffect(() => {
    const unsub = useWorkstationStore.subscribe((s) => {
      stateRef.current = s;
    });
    return unsub;
  }, []);

  // Initialize single shared WebGLRenderer once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    globalCanvasRef = canvas;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      stencil: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.localClippingEnabled = true;

    const scene = new THREE.Scene();
    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.85);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 220;
    const d = 32;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rimLight.position.set(-28, 24, -26);
    scene.add(rimLight);

    const interiorGlowLight = new THREE.PointLight(0xfff1d6, 2.2, 65, 1.4);
    interiorGlowLight.position.set(0, 6, 0);
    scene.add(interiorGlowLight);

    const skyDome = makeSkyDome();
    skyDome.visible = false;
    scene.add(skyDome);

    const groundMat = new THREE.ShadowMaterial({ opacity: 0.28 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    scene.add(ground);

    const modelGroup = new THREE.Group();
    const edgesGroup = new THREE.Group();
    const gridGroup = new THREE.Group();
    const landGroup = new THREE.Group();
    const treesGroup = new THREE.Group();
    const sectionGroup = new THREE.Group();
    const pointCloudGroup = new THREE.Group();
    const measureGroup = new THREE.Group();
    const dimensionsGroup = new THREE.Group();
    scene.add(
      modelGroup,
      edgesGroup,
      gridGroup,
      landGroup,
      treesGroup,
      sectionGroup,
      pointCloudGroup,
      measureGroup,
      dimensionsGroup
    );

    const clipPlanes = [
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), 14), // maxX
      new THREE.Plane(new THREE.Vector3(1, 0, 0), 14), // -minX
      new THREE.Plane(new THREE.Vector3(0, -1, 0), 42), // maxY
      new THREE.Plane(new THREE.Vector3(0, 1, 0), 1), // -minY
      new THREE.Plane(new THREE.Vector3(0, 0, -1), 14), // maxZ
      new THREE.Plane(new THREE.Vector3(0, 0, 1), 14), // -minZ
    ];

    sceneObjectsRef.current = {
      scene,
      modelGroup,
      edgesGroup,
      gridGroup,
      landGroup,
      treesGroup,
      sectionGroup,
      pointCloudGroup,
      measureGroup,
      dimensionsGroup,
      skyDome,
      sunLight,
      hemiLight,
      interiorGlowLight,
      elementMeshes: new Map(),
      instancedBatches: [],
      pickRecords: new Map(),
      sectionHandles: [],
      clipPlanes,
      modelCenterY: 6,
      renderedChunkHead: null,
      renderedChunkCount: 0,
    };

    let rafId = 0;
    let frames = 0;
    let fpsStart = performance.now();

    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      const host = hostRef.current;
      const ctx = sceneObjectsRef.current;
      if (!host || !ctx) return;

      const hostRect = host.getBoundingClientRect();
      const w = Math.max(1, Math.floor(hostRect.width));
      const h = Math.max(1, Math.floor(hostRect.height));
      if (
        canvas.width !== Math.floor(w * renderer.getPixelRatio()) ||
        canvas.height !== Math.floor(h * renderer.getPixelRatio())
      ) {
        renderer.setSize(w, h, false);
      }

      const st = stateRef.current;
      // Update sun
      const sunInfo = computeSunPosition(
        st.sunDate,
        st.sunTimeMinutes,
        st.sunLatitude,
        st.sunLongitude
      );
      ctx.sunLight.position.copy(sunInfo.direction);
      ctx.sunLight.visible = st.sunEnabled;
      ctx.sunLight.castShadow = st.shadowsEnabled;
      ctx.hemiLight.intensity = st.ambientOcclusionEnabled ? 0.95 : 0.65;

      // Update section box planes & wireframe
      const sb = st.sectionBox;
      ctx.clipPlanes[0].constant = sb.maxX;
      ctx.clipPlanes[1].constant = -sb.minX;
      ctx.clipPlanes[2].constant = sb.maxY;
      ctx.clipPlanes[3].constant = -sb.minY;
      ctx.clipPlanes[4].constant = sb.maxZ;
      ctx.clipPlanes[5].constant = -sb.minZ;

      ctx.sectionGroup.visible = st.sectionBoxEnabled;
      if (st.sectionBoxEnabled && ctx.sectionGroup.children.length >= 7) {
        const boxLine = ctx.sectionGroup.children[0] as THREE.LineSegments;
        const sx = Math.max(0.5, sb.maxX - sb.minX);
        const sy = Math.max(0.5, sb.maxY - sb.minY);
        const sz = Math.max(0.5, sb.maxZ - sb.minZ);
        boxLine.scale.set(sx, sy, sz);
        boxLine.position.set(
          (sb.minX + sb.maxX) / 2,
          (sb.minY + sb.maxY) / 2,
          (sb.minZ + sb.maxZ) / 2
        );

        const handlePositions: [number, number, number][] = [
          [sb.maxX, (sb.minY + sb.maxY) / 2, (sb.minZ + sb.maxZ) / 2],
          [sb.minX, (sb.minY + sb.maxY) / 2, (sb.minZ + sb.maxZ) / 2],
          [(sb.minX + sb.maxX) / 2, sb.maxY, (sb.minZ + sb.maxZ) / 2],
          [(sb.minX + sb.maxX) / 2, sb.minY, (sb.minZ + sb.maxZ) / 2],
          [(sb.minX + sb.maxX) / 2, (sb.minY + sb.maxY) / 2, sb.maxZ],
          [(sb.minX + sb.maxX) / 2, (sb.minY + sb.maxY) / 2, sb.minZ],
        ];
        handlePositions.forEach(([hx, hy, hz], idx) => {
          ctx.sectionHandles[idx]?.position.set(hx, hy, hz);
        });
      }

      ctx.gridGroup.visible = st.showGridAndLevels;
      ctx.dimensionsGroup.visible = st.showBuildingDimensions;
      ctx.landGroup.visible = st.surroundings.land;
      ctx.treesGroup.visible = st.surroundings.trees;

      // Clear whole canvas before scissor passes
      renderer.setScissorTest(false);
      renderer.setClearColor(st.theme === 'dark' ? 0x141513 : 0xf7f5ee, 1);
      renderer.clear(true, true, true);
      renderer.setScissorTest(true);

      // Render every active viewport tile using the SINGLE shared renderer
      paneRegistry.forEach((rt) => {
        const rect = rt.spec.element.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;

        const left = Math.floor(rect.left - hostRect.left);
        const bottom = Math.floor(hostRect.bottom - rect.bottom);
        const pw = Math.floor(rect.width);
        const ph = Math.floor(rect.height);

        const scLeft = Math.max(0, left);
        const scBot = Math.max(0, bottom);
        const scRight = Math.min(Math.floor(hostRect.width), left + pw);
        const scTop = Math.min(Math.floor(hostRect.height), bottom + ph);
        if (scRight <= scLeft || scTop <= scBot) return;

        renderer.setViewport(left, bottom, pw, ph);
        renderer.setScissor(scLeft, scBot, scRight - scLeft, scTop - scBot);

        const effStyle: VisualStyle = rt.spec.styleOverride ?? st.visualStyle;
        const bgMode: BackgroundMode = st.backgroundMode;
        ctx.skyDome.visible =
          (bgMode === 'sky' || st.surroundings.sky) && effStyle !== 'Hidden Line';

        if (effStyle === 'Hidden Line') {
          renderer.setClearColor(0xfaf8f2, 1);
        } else if (bgMode === 'plain') {
          renderer.setClearColor(st.theme === 'dark' ? 0x141513 : 0xe8e4d6, 1);
        } else {
          renderer.setClearColor(st.theme === 'dark' ? 0x191a17 : 0xeae6d8, 1);
        }
        renderer.clear(true, true, true);

        // Apply style & visibility per element
        const isolatedSet =
          st.isolatedElementIds.length > 0 ? new Set(st.isolatedElementIds) : null;
        const hiddenSet = new Set(st.hiddenElementIds);
        const hiddenCats = new Set(st.hiddenCategories);
        const selectedSet = new Set(st.selectedElementIds);

        // Determine active clipping planes for this pane
        const activeClips: THREE.Plane[] = st.sectionBoxEnabled ? [...ctx.clipPlanes] : [];
        if (rt.spec.mode === 'plan') {
          const planCutY = (st.activePlanFloor - 1) * 3.5 + 1.5;
          activeClips.push(new THREE.Plane(new THREE.Vector3(0, -1, 0), planCutY));
        } else if (rt.spec.mode === 'section') {
          activeClips.push(new THREE.Plane(new THREE.Vector3(0, 0, -1), 0.2));
        }

        if (ctx.instancedBatches.length > 0) {
          const styleKey = [
            effStyle,
            st.hoveredElementId ?? '',
            st.selectedElementIds.join(','),
            st.hiddenElementIds.join(','),
            st.isolatedElementIds.join(','),
            st.hiddenCategories.join(','),
            JSON.stringify(st.categoryOpacity),
            Object.keys(st.deviationMap).length,
            activeClips.length,
            st.sectionBox.minX,
            st.sectionBox.maxX,
            st.sectionBox.minY,
            st.sectionBox.maxY,
          ].join('|');

          ctx.instancedBatches.forEach((batch) => {
            const mat = batch.mesh.material as THREE.MeshStandardMaterial;
            const catAlpha = st.categoryOpacity[batch.category] ?? 1.0;
            mat.clippingPlanes = activeClips;
            mat.clipShadows = true;
            mat.wireframe = effStyle === 'Wireframe';
            mat.color.setHex(0xffffff);
            mat.depthWrite = true;
            mat.side = THREE.FrontSide;

            if (effStyle === 'Hidden Line') {
              mat.roughness = 0.95;
              mat.metalness = 0.0;
              mat.opacity = catAlpha;
              mat.transparent = catAlpha < 1;
            } else if (effStyle === 'Point Cloud') {
              mat.transparent = true;
              mat.opacity = Math.min(catAlpha, 0.16);
              mat.depthWrite = false;
            } else if (effStyle === 'Overlay') {
              mat.transparent = true;
              mat.opacity = Math.min(catAlpha, batch.category === 'Windows' ? 0.18 : 0.42);
              mat.depthWrite = false;
            } else if (effStyle === 'Wireframe') {
              mat.roughness = 0.6;
              mat.metalness = 0.1;
              mat.opacity = Math.min(catAlpha, batch.category === 'Windows' ? 0.5 : 0.92);
              mat.transparent = mat.opacity < 0.99;
            } else {
              const winOpacity = batch.category === 'Windows' ? 0.42 : 1.0;
              mat.roughness =
                batch.category === 'Windows' ? 0.1 : batch.category === 'Beams' ? 0.35 : 0.72;
              mat.metalness =
                batch.category === 'Beams' ||
                batch.category === 'Rebar' ||
                batch.category === 'MEP Sleeves'
                  ? 0.68
                  : 0.15;
              mat.opacity = Math.min(catAlpha, winOpacity);
              mat.transparent = mat.opacity < 0.99;
              mat.depthWrite = !(batch.category === 'Windows' && mat.transparent);
            }

            if (batch.lastStyleKey !== styleKey) {
              batch.lastStyleKey = styleKey;
              let matDirty = false;
              for (let i = 0; i < batch.elements.length; i++) {
                const el = batch.elements[i];
                const vis =
                  !hiddenSet.has(el.id) &&
                  !hiddenCats.has(el.category) &&
                  (!isolatedSet || isolatedSet.has(el.id));

                if (!vis) {
                  _tmpPos.set(el.planned_x, el.planned_y, el.planned_z);
                  _tmpScale.set(0, 0, 0);
                  _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
                  batch.mesh.setMatrixAt(i, _tmpMatrix);
                  matDirty = true;
                } else {
                  _tmpPos.set(el.planned_x, el.planned_y, el.planned_z);
                  _tmpScale.set(el.dim_x, el.dim_y, el.dim_z);
                  _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
                  batch.mesh.setMatrixAt(i, _tmpMatrix);
                  matDirty = true;
                }

                if (selectedSet.has(el.id)) {
                  _tmpColor.setHex(0x3b82f6);
                } else if (st.hoveredElementId === el.id) {
                  _tmpColor.setHex(0x38bdf8);
                } else if (effStyle === 'Hidden Line') {
                  _tmpColor.setHex(0xf8fafc);
                } else if (effStyle === 'Deviation Heatmap') {
                  const dev = st.deviationMap[el.id];
                  _tmpColor.setHex(dev ? (STATUS_COLORS[dev.status] ?? 0x475569) : 0x475569);
                } else {
                  _tmpColor.setHex(CATEGORY_COLORS[el.category] ?? 0x64748b);
                }
                batch.mesh.setColorAt(i, _tmpColor);
              }
              if (matDirty) batch.mesh.instanceMatrix.needsUpdate = true;
              if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
            }
          });
        }
        if (ctx.elementMeshes.size > 0) {
          ctx.elementMeshes.forEach((mesh, elId) => {
            const cat = String(mesh.userData.category || '');
            const visible =
              !hiddenSet.has(elId) &&
              !hiddenCats.has(cat) &&
              (!isolatedSet || isolatedSet.has(elId));
            mesh.visible = visible;
            if (!visible) return;

            const mat = mesh.material as THREE.MeshStandardMaterial;
            const isSel = selectedSet.has(elId);
            const isHover = st.hoveredElementId === elId;
            const isRoof = Boolean(mesh.userData.isRoofSlab);
            const catAlpha = st.categoryOpacity[cat] ?? 1.0;

            mat.clippingPlanes = isRoof ? [] : activeClips;
            mat.clipShadows = !isRoof;
            mat.wireframe = effStyle === 'Wireframe';
            mat.depthWrite = true;
            mat.side = isRoof ? THREE.DoubleSide : THREE.FrontSide;

            if (effStyle === 'Hidden Line') {
              mat.color.setHex(0xf8fafc);
              mat.roughness = 0.95;
              mat.metalness = 0.0;
              mat.opacity = isRoof ? 1.0 : catAlpha;
              mat.transparent = !isRoof && catAlpha < 1;
            } else if (effStyle === 'Deviation Heatmap') {
              const dev = st.deviationMap[elId];
              const hex = dev ? (STATUS_COLORS[dev.status] ?? 0x475569) : 0x475569;
              mat.color.setHex(hex);
              mat.roughness = 0.45;
              mat.metalness = 0.15;
              mat.opacity = isRoof ? 1.0 : cat === 'Windows' ? Math.min(catAlpha, 0.25) : catAlpha;
              mat.transparent = !isRoof && mat.opacity < 0.99;
              mat.depthWrite = isRoof || !(cat === 'Windows' && mat.transparent);
            } else if (effStyle === 'Point Cloud') {
              mat.color.setHex(CATEGORY_COLORS[cat] ?? 0x64748b);
              mat.transparent = !isRoof;
              mat.opacity = isRoof ? Math.max(catAlpha, 0.88) : Math.min(catAlpha, 0.16);
              mat.depthWrite = isRoof;
            } else if (effStyle === 'Overlay') {
              const customColor = mesh.userData.customColorHex as number | undefined;
              mat.color.setHex(customColor ?? CATEGORY_COLORS[cat] ?? 0x64748b);
              mat.roughness = 0.55;
              mat.metalness = 0.1;
              mat.transparent = !isRoof;
              mat.opacity = isRoof
                ? Math.max(catAlpha, 0.9)
                : Math.min(catAlpha, cat === 'Windows' ? 0.18 : 0.42);
              mat.depthWrite = isRoof;
              mat.side = isRoof || cat === 'Windows' ? THREE.DoubleSide : THREE.FrontSide;
            } else if (effStyle === 'Wireframe') {
              const customColor = mesh.userData.customColorHex as number | undefined;
              mat.color.setHex(customColor ?? CATEGORY_COLORS[cat] ?? 0x94a3b8);
              mat.roughness = 0.6;
              mat.metalness = 0.1;
              mat.opacity = isRoof ? 1.0 : Math.min(catAlpha, cat === 'Windows' ? 0.5 : 0.92);
              mat.transparent = !isRoof && mat.opacity < 0.99;
            } else if (effStyle === 'Consistent Colours') {
              const customColor = mesh.userData.customColorHex as number | undefined;
              mat.color.setHex(customColor ?? CATEGORY_COLORS[cat] ?? 0x64748b);
              mat.roughness = 0.9;
              mat.metalness = 0.0;
              mat.opacity = isRoof ? 1.0 : catAlpha;
              mat.transparent = !isRoof && catAlpha < 1;
            } else {
              // Realistic / Shaded
              const customColor = mesh.userData.customColorHex as number | undefined;
              const baseHex = customColor ?? CATEGORY_COLORS[cat] ?? 0x64748b;
              mat.color.setHex(baseHex);
              mat.roughness = cat === 'Windows' ? 0.08 : cat === 'Beams' ? 0.35 : 0.72;
              mat.metalness =
                cat === 'Beams' || cat === 'Rebar' || cat === 'MEP Sleeves' ? 0.68 : 0.15;
              const winOpacity = cat === 'Windows' ? 0.34 : 1.0;
              mat.opacity = isRoof ? 1.0 : Math.min(catAlpha, winOpacity);
              mat.transparent = !isRoof && mat.opacity < 0.99;
              mat.depthWrite = isRoof || !(cat === 'Windows' && mat.transparent);
              mat.side = isRoof || cat === 'Windows' ? THREE.DoubleSide : THREE.FrontSide;
            }

            if (isSel) {
              mat.emissive.setHex(0x2563eb);
              mat.emissiveIntensity = 0.55;
            } else if (isHover) {
              mat.emissive.setHex(0x38bdf8);
              mat.emissiveIntensity = 0.32;
            } else {
              mat.emissive.setHex(0x000000);
              mat.emissiveIntensity = 0;
            }
          });
        }

        ctx.edgesGroup.visible =
          effStyle === 'Hidden Line' ||
          effStyle === 'Consistent Colours' ||
          effStyle === 'Realistic' ||
          effStyle === 'Shaded';
        ctx.pointCloudGroup.visible =
          (effStyle === 'Point Cloud' ||
            effStyle === 'Overlay' ||
            effStyle === 'Deviation Heatmap' ||
            rt.spec.mode === 'scan-only') &&
          rt.spec.mode !== 'bim-only';

        // Update camera transform for this pane
        const useOrtho =
          st.projection === 'orthographic' ||
          rt.spec.mode === 'plan' ||
          rt.spec.mode === 'section' ||
          rt.spec.mode === 'elevation';

        const aspect = pw / Math.max(1, ph);
        let cam: THREE.Camera;
        if (useOrtho) {
          rt.orthoCam.left = -rt.orthoHalfH * aspect;
          rt.orthoCam.right = rt.orthoHalfH * aspect;
          rt.orthoCam.top = rt.orthoHalfH;
          rt.orthoCam.bottom = -rt.orthoHalfH;
          rt.orthoCam.updateProjectionMatrix();
          cam = rt.orthoCam;
        } else {
          rt.perspCam.aspect = aspect;
          rt.perspCam.updateProjectionMatrix();
          cam = rt.perspCam;
        }

        if (rt.spec.mode === 'plan') {
          const rad = ((st.planRotationDeg || 0) * Math.PI) / 180;
          cam.up.set(Math.sin(rad), 0, -Math.cos(rad));
          cam.position.set(rt.target.x, 65, rt.target.z);
          cam.lookAt(rt.target.x, 0, rt.target.z);
        } else if (rt.spec.mode === 'elevation') {
          cam.up.set(0, 1, 0);
          const dirMap: Record<ElevationDir, [number, number]> = {
            North: [0, -55],
            South: [0, 55],
            East: [55, 0],
            West: [-55, 0],
          };
          const [ex, ez] = dirMap[st.activeElevationDir];
          cam.position.set(rt.target.x + ex, rt.target.y, rt.target.z + ez);
          cam.lookAt(rt.target);
        } else {
          cam.up.set(0, 1, 0);
          const cp = Math.cos(rt.pitch);
          cam.position.set(
            rt.target.x + rt.distance * cp * Math.sin(rt.yaw),
            rt.target.y + rt.distance * Math.sin(rt.pitch),
            rt.target.z + rt.distance * cp * Math.cos(rt.yaw)
          );
          cam.lookAt(rt.target);
        }

        renderer.render(scene, cam);
      });

      frames++;
      const now = performance.now();
      if (now - fpsStart >= 500) {
        const fps = Math.round((frames * 1000) / (now - fpsStart));
        useWorkstationStore.getState().setMeasuredFps(fps);
        frames = 0;
        fpsStart = now;
      }
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      cancelAnimationFrame(rafId);
      useWorkstationStore
        .getState()
        .setStatusHint('WebGL GPU context paused — waiting for automatic recovery.');
    };
    const onContextRestored = () => {
      renderLoop();
      useWorkstationStore.getState().setStatusHint('WebGL 3D context restored.');
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    renderLoop();

    return () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      disposeElementGeometryCache();
      skyDome.geometry.dispose();
      (skyDome.material as THREE.Material).dispose();
      ground.geometry.dispose();
      groundMat.dispose();
      renderer.dispose();
      globalCanvasRef = null;
    };
  }, [hostRef]);

  // Rebuild 3D model meshes (with InstancedMesh >= 150 elements + single merged edge draw call), grid, levels, and section box
  const detailLevel = useWorkstationStore((s) => s.detailLevel);
  const pointCloudChunks = useWorkstationStore((s) => s.pointCloudChunks);
  const cameraCommandSeq = useWorkstationStore((s) => s.cameraCommandSeq);
  const pendingCameraPreset = useWorkstationStore((s) => s.pendingCameraPreset);

  useEffect(() => {
    const ctx = sceneObjectsRef.current;
    if (!ctx) return;

    // Clear old groups cleanly
    const clearGrp = (g: THREE.Group, disposeGeo = false) => {
      while (g.children.length > 0) {
        const c = g.children[0];
        g.remove(c);
        if (disposeGeo && (c as THREE.Mesh).geometry) (c as THREE.Mesh).geometry.dispose();
        const m = (c as THREE.Mesh).material;
        if (m) {
          if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
          else m.dispose();
        }
      }
    };

    clearGrp(ctx.modelGroup, false);
    ctx.instancedBatches.forEach((b) => b.mesh.geometry.dispose());
    ctx.instancedBatches = [];
    clearGrp(ctx.edgesGroup, true);
    clearGrp(ctx.gridGroup, true);
    clearGrp(ctx.landGroup, true);
    clearGrp(ctx.treesGroup, true);
    clearGrp(ctx.sectionGroup, true);
    clearGrp(ctx.dimensionsGroup, true);
    ctx.elementMeshes.clear();
    ctx.pickRecords.clear();
    ctx.sectionHandles = [];

    const dl: DetailLevel = detailLevel;

    const shapedCategories = new Set(['Slabs', 'Windows', 'Furniture', 'Stairs']);
    const useInstancing = normalizedElements.length >= 150;
    const batchableEls = useInstancing
      ? normalizedElements.filter((el) => !shapedCategories.has(el.category))
      : [];
    const individualEls = useInstancing
      ? normalizedElements.filter((el) => shapedCategories.has(el.category))
      : normalizedElements;

    if (batchableEls.length > 0) {
      // Batch uniform rectangular structural members -> few draw calls even at 5,000+ elements
      // while preserving exact polygonal/curved shapes for Slabs, Curtain Walls, Stairs, and Furniture.
      const byCat = new Map<string, ElementItem[]>();
      batchableEls.forEach((el) => {
        const arr = byCat.get(el.category) ?? [];
        arr.push(el);
        byCat.set(el.category, arr);
        ctx.pickRecords.set(el.id, {
          id: el.id,
          name: el.name,
          category: el.category,
          px: el.planned_x,
          py: el.planned_y,
          pz: el.planned_z,
          dx: el.dim_x,
          dy: el.dim_y,
          dz: el.dim_z,
        });
      });

      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      (unitBox as THREE.BufferGeometry & { computeBoundsTree?: () => void }).computeBoundsTree?.();

      byCat.forEach((catEls, cat) => {
        const geo = unitBox.clone();
        const mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.65,
          metalness: 0.2,
        });
        const imesh = new THREE.InstancedMesh(geo, mat, catEls.length);
        imesh.castShadow = catEls.length < 1500;
        imesh.receiveShadow = catEls.length < 1500;
        imesh.frustumCulled = false;
        const baseColor = new THREE.Color(CATEGORY_COLORS[cat] ?? 0x64748b);

        catEls.forEach((el, idx) => {
          _tmpPos.set(el.planned_x, el.planned_y, el.planned_z);
          _tmpScale.set(el.dim_x, el.dim_y, el.dim_z);
          _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
          imesh.setMatrixAt(idx, _tmpMatrix);
          imesh.setColorAt(idx, baseColor);
        });
        imesh.instanceMatrix.needsUpdate = true;
        if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;

        imesh.userData = { batchCategory: cat };
        ctx.modelGroup.add(imesh);
        ctx.instancedBatches.push({
          mesh: imesh,
          category: cat,
          elements: catEls,
          lastStyleKey: '',
        });
      });
      unitBox.dispose();
    }
    if (individualEls.length > 0) {
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.45,
      });
      individualEls.forEach((el) => {
        const props = (el.properties_json ?? {}) as Record<string, unknown>;
        const shapeHint = String(props.shape || project?.footprint_shape || 'rectangle');
        const isCurtainWall = Boolean(props.curtain_wall);
        const isRoofSlab = isRoofSlabElement(el);
        const rawColor = props.color_hex;
        const customColorHex =
          typeof rawColor === 'number'
            ? rawColor
            : typeof rawColor === 'string' && rawColor.startsWith('#')
              ? parseInt(rawColor.slice(1), 16)
              : undefined;

        const geo = getElementGeometry(
          el.category,
          el.dim_x,
          el.dim_y,
          el.dim_z,
          dl,
          shapeHint,
          isCurtainWall
        );
        const mat = new THREE.MeshStandardMaterial({
          color: customColorHex ?? CATEGORY_COLORS[el.category] ?? 0x64748b,
          roughness: 0.65,
          metalness: 0.2,
          side: isRoofSlab || el.category === 'Windows' ? THREE.DoubleSide : THREE.FrontSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(el.planned_x, el.planned_y, el.planned_z);
        mesh.castShadow = el.category !== 'Windows';
        mesh.receiveShadow = true;
        if (isRoofSlab) {
          mesh.frustumCulled = false;
          mesh.renderOrder = 2;
        } else if (el.category === 'Windows') {
          mesh.frustumCulled = false;
          mesh.renderOrder = 1;
        }
        mesh.userData = {
          elementId: el.id,
          name: el.name,
          category: el.category,
          customColorHex,
          isCurtainWall,
          isRoofSlab,
        };
        ctx.modelGroup.add(mesh);
        ctx.elementMeshes.set(el.id, mesh);
        ctx.pickRecords.set(el.id, {
          id: el.id,
          name: el.name,
          category: el.category,
          px: el.planned_x,
          py: el.planned_y,
          pz: el.planned_z,
          dx: el.dim_x,
          dy: el.dim_y,
          dz: el.dim_z,
        });

        if (dl !== 'Coarse' && !isCurtainWall) {
          const eg = new THREE.EdgesGeometry(geo, 30);
          const lines = new THREE.LineSegments(eg, edgeMat);
          lines.position.copy(mesh.position);
          ctx.edgesGroup.add(lines);
        }
      });
    }

    // Batched crisp architectural edges in 1 single LineSegments draw call (only for instanced structural elements)
    if (batchableEls.length > 0 && dl !== 'Coarse' && batchableEls.length <= 5500) {
      const n = batchableEls.length;
      const edgeVerts = new Float32Array(n * 24 * 3);
      let ptr = 0;
      const pushSeg = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
        edgeVerts[ptr++] = x1;
        edgeVerts[ptr++] = y1;
        edgeVerts[ptr++] = z1;
        edgeVerts[ptr++] = x2;
        edgeVerts[ptr++] = y2;
        edgeVerts[ptr++] = z2;
      };
      batchableEls.forEach((el) => {
        const hx = el.dim_x * 0.5;
        const hy = el.dim_y * 0.5;
        const hz = el.dim_z * 0.5;
        const x0 = el.planned_x - hx,
          x1 = el.planned_x + hx;
        const y0 = el.planned_y - hy,
          y1 = el.planned_y + hy;
        const z0 = el.planned_z - hz,
          z1 = el.planned_z + hz;
        pushSeg(x0, y0, z0, x1, y0, z0);
        pushSeg(x1, y0, z0, x1, y0, z1);
        pushSeg(x1, y0, z1, x0, y0, z1);
        pushSeg(x0, y0, z1, x0, y0, z0);
        pushSeg(x0, y1, z0, x1, y1, z0);
        pushSeg(x1, y1, z0, x1, y1, z1);
        pushSeg(x1, y1, z1, x0, y1, z1);
        pushSeg(x0, y1, z1, x0, y1, z0);
        pushSeg(x0, y0, z0, x0, y1, z0);
        pushSeg(x1, y0, z0, x1, y1, z0);
        pushSeg(x1, y0, z1, x1, y1, z1);
        pushSeg(x0, y0, z1, x0, y1, z1);
      });
      const edgeGeo = new THREE.BufferGeometry();
      edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgeVerts, 3));
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.42,
      });
      ctx.edgesGroup.add(new THREE.LineSegments(edgeGeo, edgeMat));
    }

    const bStats = computeBuildingMeasurements(normalizedElements, project, levels);
    const [bMinX, bMinY, bMinZ] = bStats.boundsMin;
    const [bMaxX, bMaxY, bMaxZ] = bStats.boundsMax;
    const centerY = (bMinY + bMaxY) * 0.5;
    const boundRadius = Math.max(
      7,
      Math.hypot(bStats.widthM * 0.5, bStats.heightM * 0.5, bStats.depthM * 0.5)
    );
    ctx.modelCenterY = Math.max(2, centerY);
    ctx.interiorGlowLight.position.set(0, ctx.modelCenterY, 0);

    activeFitCenterY = ctx.modelCenterY;
    activeFitDistance = Math.max(22, boundRadius * 2.55);
    activeFitOrthoH = Math.max(12, boundRadius * 1.18);
    paneRegistry.forEach((rt) => {
      rt.target.set(0, activeFitCenterY, 0);
      rt.distance = activeFitDistance;
      rt.orthoHalfH = activeFitOrthoH;
    });

    // Build 3D dimension callout lines (Overall W x D x H + Pillar-to-Pillar spans)
    const dimCyanMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
    });
    const dimGoldMat = new THREE.LineBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.95,
    });
    const pushDimLine = (
      a: [number, number, number],
      b: [number, number, number],
      label: string,
      mat: THREE.LineBasicMaterial,
      color: string
    ) => {
      ctx.dimensionsGroup.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(...a),
            new THREE.Vector3(...b),
          ]),
          mat
        )
      );
      const sp = makeTextSprite(label, color);
      sp.position.set((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5 + 0.45, (a[2] + b[2]) * 0.5);
      sp.scale.set(4.0, 1.0, 1);
      ctx.dimensionsGroup.add(sp);
    };

    if (normalizedElements.length > 0) {
      const marginZ = bMaxZ + 1.8;
      const marginX = bMaxX + 1.8;
      pushDimLine(
        [bMinX, 0.2, marginZ],
        [bMaxX, 0.2, marginZ],
        `W: ${bStats.widthM} m`,
        dimCyanMat,
        '#38bdf8'
      );
      pushDimLine(
        [marginX, 0.2, bMinZ],
        [marginX, 0.2, bMaxZ],
        `D: ${bStats.depthM} m`,
        dimCyanMat,
        '#38bdf8'
      );
      pushDimLine(
        [marginX, bMinY, bMaxZ],
        [marginX, bMaxY, bMaxZ],
        `H: ${bStats.heightM} m`,
        dimCyanMat,
        '#38bdf8'
      );

      bStats.pillarPairs.slice(0, 8).forEach((pair) => {
        pushDimLine(
          [pair.from[0], 0.35, pair.from[2]],
          [pair.to[0], 0.35, pair.to[2]],
          `Span ${pair.distanceM} m`,
          dimGoldMat,
          '#facc15'
        );
      });
    }

    // Structural Grid Axes (A-E, 1-5) + Level Datum Lines
    const plotW = Math.max(12, (project?.plot_width ?? 14) + 6);
    const plotD = Math.max(12, (project?.plot_depth ?? 12) + 6);
    const gridMat = new THREE.LineBasicMaterial({
      color: 0x78716c,
      transparent: true,
      opacity: 0.25,
    });
    const axisLabels = ['A', 'B', 'C', 'D', 'E'];
    for (let i = 0; i < 5; i++) {
      const t = -0.5 + i * 0.25;
      const gx = t * plotW;
      const gz = t * plotD;
      const lineX = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(gx, 0.01, -plotD * 0.62),
          new THREE.Vector3(gx, 0.01, plotD * 0.62),
        ]),
        gridMat
      );
      const lineZ = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-plotW * 0.62, 0.01, gz),
          new THREE.Vector3(plotW * 0.62, 0.01, gz),
        ]),
        gridMat
      );
      ctx.gridGroup.add(lineX, lineZ);

      const spA = makeTextSprite(axisLabels[i], '#93c5fd');
      spA.position.set(gx, 0.3, plotD * 0.66);
      const spN = makeTextSprite(String(i + 1), '#94a3b8');
      spN.position.set(-plotW * 0.66, 0.3, gz);
      ctx.gridGroup.add(spA, spN);
    }

    levels.forEach((lvl) => {
      const y = lvl.elevation_m;
      const rectPts = [
        new THREE.Vector3(-plotW * 0.55, y, -plotD * 0.55),
        new THREE.Vector3(plotW * 0.55, y, -plotD * 0.55),
        new THREE.Vector3(plotW * 0.55, y, plotD * 0.55),
        new THREE.Vector3(-plotW * 0.55, y, plotD * 0.55),
        new THREE.Vector3(-plotW * 0.55, y, -plotD * 0.55),
      ];
      ctx.gridGroup.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(rectPts),
          new THREE.LineBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.35 })
        )
      );
      const spLvl = makeTextSprite(`${lvl.name} (${y.toFixed(1)}m)`, '#bae6fd');
      spLvl.position.set(plotW * 0.62, y + 0.25, -plotD * 0.55);
      ctx.gridGroup.add(spLvl);
    });

    // Section Box wireframe + 6 draggable face handles
    const unitBoxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    const sbWire = new THREE.LineSegments(
      unitBoxEdges,
      new THREE.LineBasicMaterial({ color: 0xe09f3e })
    );
    ctx.sectionGroup.add(sbWire);

    const handleAxes = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'];
    handleAxes.forEach((axis) => {
      const hMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0xe09f3e })
      );
      hMesh.userData = { sectionHandleAxis: axis };
      ctx.sectionGroup.add(hMesh);
      ctx.sectionHandles.push(hMesh);
    });

    // Architectural Surroundings: Land parcel (lawn + paved plinth + walkway) & Trees
    const siteW = Math.max(26, plotW * 1.9);
    const siteD = Math.max(26, plotD * 1.9);

    const turfMat = new THREE.MeshStandardMaterial({
      color: 0x7ea87b,
      roughness: 0.92,
      metalness: 0.02,
    });
    const turfMesh = new THREE.Mesh(new THREE.BoxGeometry(siteW, 0.14, siteD), turfMat);
    turfMesh.position.set(0, -0.09, 0);
    turfMesh.receiveShadow = true;
    ctx.landGroup.add(turfMesh);

    const patioMat = new THREE.MeshStandardMaterial({
      color: 0xd9ddd6,
      roughness: 0.85,
      metalness: 0.05,
    });
    const patioMesh = new THREE.Mesh(
      new THREE.BoxGeometry(plotW * 0.82, 0.06, plotD * 0.82),
      patioMat
    );
    patioMesh.position.set(0, -0.015, 0);
    patioMesh.receiveShadow = true;
    ctx.landGroup.add(patioMesh);

    const walkMat = new THREE.MeshStandardMaterial({
      color: 0xc5cbc3,
      roughness: 0.88,
      metalness: 0.04,
    });
    const walkMesh = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.04, siteD * 0.36), walkMat);
    walkMesh.position.set(0, -0.005, plotD * 0.41 + siteD * 0.14);
    walkMesh.receiveShadow = true;
    ctx.landGroup.add(walkMesh);

    // Stylized botanical architectural trees placed cleanly around the parcel perimeter
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6e4e37, roughness: 0.9 });
    const leafMatA = new THREE.MeshStandardMaterial({ color: 0x3b6e4c, roughness: 0.82 });
    const leafMatB = new THREE.MeshStandardMaterial({ color: 0x528862, roughness: 0.8 });
    const treeRingX = plotW * 0.52 + 2.4;
    const treeRingZ = plotD * 0.52 + 2.4;
    const treePlacements: Array<[number, number, number, boolean]> = [
      [-treeRingX, -treeRingZ, 1.05, false],
      [0, -treeRingZ - 1.2, 1.15, true],
      [treeRingX, -treeRingZ, 0.95, false],
      [-treeRingX - 1.0, 0, 1.1, true],
      [treeRingX + 1.0, 0, 1.0, false],
      [-treeRingX, treeRingZ, 1.2, true],
      [-treeRingX * 0.55, treeRingZ + 1.4, 0.9, false],
      [treeRingX * 0.55, treeRingZ + 1.4, 1.05, true],
      [treeRingX, treeRingZ, 1.15, false],
      [treeRingX * 0.85, -treeRingZ * 0.55, 0.88, true],
    ];
    treePlacements.forEach(([tx, tz, sc, isConifer], idx) => {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18 * sc, 0.24 * sc, 1.9 * sc, 8),
        trunkMat
      );
      trunk.position.set(tx, 0.92 * sc, tz);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      ctx.treesGroup.add(trunk);

      if (isConifer) {
        const c1 = new THREE.Mesh(
          new THREE.ConeGeometry(1.45 * sc, 2.5 * sc, 9),
          idx % 2 === 0 ? leafMatA : leafMatB
        );
        c1.position.set(tx, 2.45 * sc, tz);
        c1.castShadow = true;
        c1.receiveShadow = true;
        const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.1 * sc, 2.0 * sc, 9), leafMatB);
        c2.position.set(tx, 3.65 * sc, tz);
        c2.castShadow = true;
        ctx.treesGroup.add(c1, c2);
      } else {
        const crown = new THREE.Mesh(
          new THREE.IcosahedronGeometry(1.45 * sc, 1),
          idx % 2 === 0 ? leafMatA : leafMatB
        );
        crown.position.set(tx, 2.75 * sc, tz);
        crown.castShadow = true;
        crown.receiveShadow = true;
        ctx.treesGroup.add(crown);
      }
    });
  }, [project, levels, normalizedElements, detailLevel]);

  // Stream octree point cloud chunks incrementally (up to 2M+ points without tearing down prior chunks)
  useEffect(() => {
    const ctx = sceneObjectsRef.current;
    if (!ctx) return;

    const headChanged =
      pointCloudChunks.length === 0 ||
      pointCloudChunks.length < ctx.renderedChunkCount ||
      ctx.renderedChunkHead !== pointCloudChunks[0]?.positions;

    if (headChanged) {
      while (ctx.pointCloudGroup.children.length > 0) {
        const c = ctx.pointCloudGroup.children[0] as THREE.Points;
        ctx.pointCloudGroup.remove(c);
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      }
      ctx.renderedChunkCount = 0;
      ctx.renderedChunkHead = pointCloudChunks[0]?.positions ?? null;
    }

    for (let i = ctx.renderedChunkCount; i < pointCloudChunks.length; i++) {
      const chunk = pointCloudChunks[i];
      if (!chunk || chunk.pointCount === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(chunk.positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(chunk.colors, 3));
      geo.computeBoundingSphere();
      const mat = new THREE.PointsMaterial({
        size: 0.08,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        sizeAttenuation: true,
      });
      const ptsObj = new THREE.Points(geo, mat);
      ptsObj.frustumCulled = true;
      ctx.pointCloudGroup.add(ptsObj);
    }
    ctx.renderedChunkCount = pointCloudChunks.length;
  }, [pointCloudChunks]);

  // Apply camera presets from Ribbon / ViewCube
  useEffect(() => {
    if (!pendingCameraPreset || !sceneObjectsRef.current) return;
    paneRegistry.forEach((_, pid) => {
      applyPanePreset(pid, pendingCameraPreset, sceneObjectsRef.current!.modelCenterY);
    });
  }, [cameraCommandSeq, pendingCameraPreset]);

  // Pointer interaction dispatcher bound on hostRef so all panes share exact raycasting & marquee
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    let activePane: PaneRuntime | null = null;
    let dragMode: 'orbit' | 'pan' | 'marquee' | 'section-handle' | null = null;
    let dragHandleAxis: string | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let movedDist = 0;

    function findPaneAt(clientX: number, clientY: number): PaneRuntime | null {
      for (const rt of paneRegistry.values()) {
        const r = rt.spec.element.getBoundingClientRect();
        if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          return rt;
        }
      }
      return null;
    }

    function getCamForPane(rt: PaneRuntime): THREE.Camera {
      const st = stateRef.current;
      const useOrtho =
        st.projection === 'orthographic' ||
        rt.spec.mode === 'plan' ||
        rt.spec.mode === 'section' ||
        rt.spec.mode === 'elevation';
      return useOrtho ? rt.orthoCam : rt.perspCam;
    }

    function updateMeasureGraphics(pts: THREE.Vector3[]) {
      const ctx = sceneObjectsRef.current;
      if (!ctx) return;
      while (ctx.measureGroup.children.length > 0) {
        const c = ctx.measureGroup.children[0] as THREE.Mesh | THREE.Line;
        ctx.measureGroup.remove(c);
        c.geometry?.dispose();
        const m = c.material;
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else m?.dispose();
      }
      if (pts.length === 0) return;
      pts.forEach((p) => {
        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 10, 10),
          new THREE.MeshBasicMaterial({ color: 0xfacc15 })
        );
        dot.position.copy(p);
        ctx.measureGroup.add(dot);
      });
      if (pts.length >= 2) {
        const linePts =
          pts.length >= 3 && stateRef.current.activeTool === 'measure-area'
            ? [...pts, pts[0]]
            : pts;
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(linePts),
          new THREE.LineBasicMaterial({ color: 0xfacc15 })
        );
        ctx.measureGroup.add(line);
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      const rt = findPaneAt(e.clientX, e.clientY);
      if (!rt) return;
      activePane = rt;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      movedDist = 0;

      const ctx = sceneObjectsRef.current;
      const rect = rt.spec.element.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      const cam = getCamForPane(rt);
      raycaster.setFromCamera(pointerNdc, cam);

      // Check section box handles first
      if (ctx && stateRef.current.sectionBoxEnabled && e.button === 0) {
        const handleHits = raycaster.intersectObjects(ctx.sectionHandles, false);
        if (handleHits.length > 0) {
          dragMode = 'section-handle';
          dragHandleAxis = String(handleHits[0].object.userData.sectionHandleAxis || '');
          return;
        }
      }

      if (e.shiftKey && e.button === 0) {
        dragMode = 'marquee';
      } else if (e.button === 2 || e.button === 1) {
        dragMode = 'pan';
      } else {
        dragMode = 'orbit';
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const ctx = sceneObjectsRef.current;
      if (!ctx) return;

      if (!activePane || !dragMode) {
        // Hover pre-highlight via BVH
        const rt = findPaneAt(e.clientX, e.clientY);
        if (!rt) return;
        const rect = rt.spec.element.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, getCamForPane(rt));
        const pickables: THREE.Object3D[] =
          ctx.instancedBatches.length > 0
            ? ctx.instancedBatches.map((b) => b.mesh)
            : Array.from(ctx.elementMeshes.values()).filter((m) => m.visible);
        const hits = raycaster.intersectObjects(pickables, false);
        if (hits.length > 0) {
          const hit = hits[0];
          if (hit.object instanceof THREE.InstancedMesh && hit.instanceId !== undefined) {
            const batch = ctx.instancedBatches.find((b) => b.mesh === hit.object);
            const el = batch?.elements[hit.instanceId];
            if (el) {
              useWorkstationStore.getState().setHoveredElement(el.id, el.name);
              return;
            }
          }
          const ud = hit.object.userData;
          useWorkstationStore.getState().setHoveredElement(ud.elementId, ud.name);
        } else {
          useWorkstationStore.getState().setHoveredElement(null, null);
        }
        return;
      }

      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedDist += Math.hypot(dx, dy);
      lastX = e.clientX;
      lastY = e.clientY;

      if (dragMode === 'section-handle' && dragHandleAxis) {
        const sb = { ...stateRef.current.sectionBox };
        const step = (dx - dy) * 0.05;
        if (dragHandleAxis === '+X') sb.maxX = Math.max(sb.minX + 1, sb.maxX + step);
        else if (dragHandleAxis === '-X') sb.minX = Math.min(sb.maxX - 1, sb.minX + step);
        else if (dragHandleAxis === '+Y') sb.maxY = Math.max(sb.minY + 1, sb.maxY - dy * 0.05);
        else if (dragHandleAxis === '-Y') sb.minY = Math.min(sb.maxY - 1, sb.minY - dy * 0.05);
        else if (dragHandleAxis === '+Z') sb.maxZ = Math.max(sb.minZ + 1, sb.maxZ + step);
        else if (dragHandleAxis === '-Z') sb.minZ = Math.min(sb.maxZ - 1, sb.minZ + step);
        useWorkstationStore.getState().setSectionBox(sb);
      } else if (dragMode === 'marquee') {
        const rect = activePane.spec.element.getBoundingClientRect();
        const x1 = startX - rect.left;
        const y1 = startY - rect.top;
        const x2 = e.clientX - rect.left;
        const y2 = e.clientY - rect.top;
        activePane.spec.onMarqueeRect?.({
          x: Math.min(x1, x2),
          y: Math.min(y1, y2),
          w: Math.abs(x2 - x1),
          h: Math.abs(y2 - y1),
          crossing: x2 < x1,
        });
      } else if (dragMode === 'pan') {
        const panScale = activePane.distance * 0.0014;
        if (activePane.spec.mode === 'plan') {
          const rad = ((stateRef.current.planRotationDeg || 0) * Math.PI) / 180;
          const upVec = new THREE.Vector3(Math.sin(rad), 0, -Math.cos(rad));
          const rightVec = new THREE.Vector3(Math.cos(rad), 0, Math.sin(rad));
          activePane.target.addScaledVector(rightVec, -dx * panScale);
          activePane.target.addScaledVector(upVec, dy * panScale);
        } else {
          const right = new THREE.Vector3(Math.cos(activePane.yaw), 0, -Math.sin(activePane.yaw));
          activePane.target.addScaledVector(right, -dx * panScale);
          activePane.target.y += dy * panScale;
        }
      } else if (dragMode === 'orbit') {
        if (activePane.spec.mode === 'plan') {
          useWorkstationStore
            .getState()
            .setPlanRotationDeg((stateRef.current.planRotationDeg || 0) + dx * 0.45);
        } else {
          activePane.yaw -= dx * 0.007;
          activePane.pitch = Math.max(-1.45, Math.min(1.54, activePane.pitch + dy * 0.007));
          activePane.spec.onCameraOrientation?.(activePane.yaw, activePane.pitch);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const ctx = sceneObjectsRef.current;
      if (activePane && ctx) {
        const rect = activePane.spec.element.getBoundingClientRect();

        if (dragMode === 'marquee') {
          activePane.spec.onMarqueeRect?.(null);
          const xMin = Math.min(startX, e.clientX);
          const xMax = Math.max(startX, e.clientX);
          const yMin = Math.min(startY, e.clientY);
          const yMax = Math.max(startY, e.clientY);
          const isCrossing = e.clientX < startX; // R->L = crossing, L->R = window
          const cam = getCamForPane(activePane);
          const matched: string[] = [];
          const boxMin = new THREE.Vector3();
          const boxMax = new THREE.Vector3();
          const corners = Array.from({ length: 8 }, () => new THREE.Vector3());
          const stNow = stateRef.current;
          const isoSet =
            stNow.isolatedElementIds.length > 0 ? new Set(stNow.isolatedElementIds) : null;
          const hidSet = new Set(stNow.hiddenElementIds);
          const hidCats = new Set(stNow.hiddenCategories);

          ctx.pickRecords.forEach((rec, elId) => {
            if (hidSet.has(elId) || hidCats.has(rec.category) || (isoSet && !isoSet.has(elId))) {
              return;
            }
            boxMin.set(rec.px - rec.dx * 0.5, rec.py - rec.dy * 0.5, rec.pz - rec.dz * 0.5);
            boxMax.set(rec.px + rec.dx * 0.5, rec.py + rec.dy * 0.5, rec.pz + rec.dz * 0.5);
            corners[0].set(boxMin.x, boxMin.y, boxMin.z);
            corners[1].set(boxMax.x, boxMin.y, boxMin.z);
            corners[2].set(boxMin.x, boxMax.y, boxMin.z);
            corners[3].set(boxMax.x, boxMax.y, boxMin.z);
            corners[4].set(boxMin.x, boxMin.y, boxMax.z);
            corners[5].set(boxMax.x, boxMin.y, boxMax.z);
            corners[6].set(boxMin.x, boxMax.y, boxMax.z);
            corners[7].set(boxMax.x, boxMax.y, boxMax.z);

            let pMinX = Infinity;
            let pMaxX = -Infinity;
            let pMinY = Infinity;
            let pMaxY = -Infinity;
            corners.forEach((c) => {
              c.project(cam);
              const sx = rect.left + (c.x + 1) * 0.5 * rect.width;
              const sy = rect.top + (1 - c.y) * 0.5 * rect.height;
              pMinX = Math.min(pMinX, sx);
              pMaxX = Math.max(pMaxX, sx);
              pMinY = Math.min(pMinY, sy);
              pMaxY = Math.max(pMaxY, sy);
            });

            const enclosed = pMinX >= xMin && pMaxX <= xMax && pMinY >= yMin && pMaxY <= yMax;
            const intersects = !(pMaxX < xMin || pMinX > xMax || pMaxY < yMin || pMinY > yMax);
            if ((isCrossing && intersects) || (!isCrossing && enclosed)) {
              matched.push(elId);
            }
          });
          useWorkstationStore.getState().setSelectedElementIds(matched);
          useWorkstationStore
            .getState()
            .setStatusHint(
              `${isCrossing ? 'Crossing' : 'Window'} selected ${matched.length} element(s).`
            );
        } else if (movedDist < 5 && e.button === 0) {
          pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, getCamForPane(activePane));
          const pickables: THREE.Object3D[] = [
            ...ctx.instancedBatches.map((b) => b.mesh),
            ...Array.from(ctx.elementMeshes.values()).filter((m) => m.visible),
          ];
          const hits = raycaster.intersectObjects(pickables, false);

          const st = stateRef.current;
          if (st.activeTool !== 'select' && hits.length > 0) {
            const snap = snapIntersectionPoint(hits[0], st.snapMode);
            activePane.measurePts = [...activePane.measurePts, snap.point];
            const pts = activePane.measurePts;
            updateMeasureGraphics(pts);

            if (st.activeTool === 'measure-distance' && pts.length >= 2) {
              const dist = pts[pts.length - 2].distanceTo(pts[pts.length - 1]);
              activePane.spec.onMeasureReadout?.(
                `Distance (${snap.kind} snap): ${dist.toFixed(3)} m (${Math.round(dist * 1000)} mm)`
              );
              if (pts.length >= 2) activePane.measurePts = [pts[pts.length - 1]];
            } else if (st.activeTool === 'measure-angle' && pts.length >= 3) {
              const a = pts[0].clone().sub(pts[1]).normalize();
              const b = pts[2].clone().sub(pts[1]).normalize();
              const deg = (Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) * 180) / Math.PI;
              activePane.spec.onMeasureReadout?.(`Angle (${snap.kind} snap): ${deg.toFixed(1)}°`);
              activePane.measurePts = [];
            } else if (st.activeTool === 'measure-area' && pts.length >= 3) {
              const area = computePolygonArea(pts);
              activePane.spec.onMeasureReadout?.(
                `Area (${pts.length} pts, ${snap.kind}): ${area.toFixed(2)} m²`
              );
            } else {
              activePane.spec.onMeasureReadout?.(
                `Picked point ${pts.length} (${snap.kind} snap) — click next point`
              );
            }
          } else if (hits.length > 0) {
            const hit = hits[0];
            let elId = String(hit.object.userData.elementId || '');
            if (hit.object instanceof THREE.InstancedMesh && hit.instanceId !== undefined) {
              const batch = ctx.instancedBatches.find((b) => b.mesh === hit.object);
              elId = batch?.elements[hit.instanceId]?.id ?? elId;
            }
            if (e.ctrlKey || e.metaKey) {
              const cur = st.selectedElementIds;
              const next = cur.includes(elId) ? cur.filter((x) => x !== elId) : [...cur, elId];
              useWorkstationStore.getState().setSelectedElementIds(next);
            } else if (elId) {
              useWorkstationStore.getState().setSelectedElementIds([elId]);
            }
          } else if (!e.ctrlKey && !e.metaKey) {
            useWorkstationStore.getState().setSelectedElementIds([]);
          }
        }
      }

      activePane = null;
      dragMode = null;
      dragHandleAxis = null;
    };

    const onWheel = (e: WheelEvent) => {
      const rt = findPaneAt(e.clientX, e.clientY);
      if (!rt) return;
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.1 : 0.9;
      rt.distance = Math.max(3, Math.min(200, rt.distance * factor));
      rt.orthoHalfH = Math.max(2, Math.min(120, rt.orthoHalfH * factor));
    };

    const onContextMenu = (e: MouseEvent) => {
      if (findPaneAt(e.clientX, e.clientY)) e.preventDefault();
    };

    host.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('contextmenu', onContextMenu);

    return () => {
      host.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('contextmenu', onContextMenu);
    };
  }, [hostRef]);

  return (
    <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 w-full h-full z-0" />
  );
}
