import {defineConfig,globalIgnores} from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
export default defineConfig([...next,globalIgnores([".next/**","next-env.d.ts","public/sw.js","test-results/**","worker/**","worker-node/**"])]);
