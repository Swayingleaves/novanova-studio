import { InferenceSession, Tensor, env } from "./runtime/ort.wasm.min.mjs";

env.wasm.numThreads = 1;
env.wasm.wasmPaths = new URL("./runtime/", import.meta.url).href;
let session;

// 输入为缩至 320 像素的预览，原始像素只在主线程参与合成。
self.onmessage = async ({ data }) => {
    try {
        session ??= await InferenceSession.create(new URL("./u2netp.onnx", import.meta.url).href, { executionProviders: ["wasm"] });
        const pixels = new Tensor("float32", data, [1, 3, 320, 320]);
        const name = session.outputNames[0];
        const result = await session.run({ [session.inputNames[0]]: pixels }, [name]);
        const mask = result[name].data;
        self.postMessage(mask, [mask.buffer]);
    } catch (error) {
        console.error("商品主体识别失败", error);
        self.postMessage(null);
    }
};
