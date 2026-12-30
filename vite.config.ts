import { licenseGate } from './src/licenses/vite-gate.ts';

const root = import.meta.dirname;

export default { root, plugins: [licenseGate(root)] };
