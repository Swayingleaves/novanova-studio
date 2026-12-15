import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// 运行文件与依赖版本保持一致，浏览器推理只访问本站资源。
const folder = dirname(createRequire(import.meta.url).resolve("onnxruntime-web"));
const output = new URL("../public/ecommerce/runtime/", import.meta.url);
await mkdir(output, { recursive: true });
for (const name of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
    await copyFile(join(folder, name), new URL(name, output));
}
