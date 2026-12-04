import * as OBC from '@thatopen/components';
import type * as THREE from 'three';

let sharedComponents: OBC.Components | null = null;
let initialized = false;

/**
 * Provides a lazy-initialized @thatopen/components instance wired to local
 * /wasm/ web-ifc & fragments worker binaries for browser-side IFC -> Fragment loading.
 */
export async function getThatOpenLoader(): Promise<{
  components: OBC.Components;
  ifcLoader: OBC.IfcLoader;
  fragments: OBC.FragmentsManager;
}> {
  if (!sharedComponents) {
    sharedComponents = new OBC.Components();
    sharedComponents.init();
  }
  const fragments = sharedComponents.get(OBC.FragmentsManager);
  const ifcLoader = sharedComponents.get(OBC.IfcLoader);

  if (!initialized) {
    fragments.init('/wasm/fragments-worker.mjs');
    ifcLoader.settings.wasm = {
      path: '/wasm/',
      absolute: true,
    };
    await ifcLoader.setup();
    initialized = true;
  }

  return { components: sharedComponents, ifcLoader, fragments };
}

export async function loadIfcBufferToThreeGroup(
  buffer: Uint8Array,
  modelId: string
): Promise<THREE.Object3D> {
  const { ifcLoader } = await getThatOpenLoader();
  const model = await ifcLoader.load(buffer, false, modelId);
  return model.object;
}
