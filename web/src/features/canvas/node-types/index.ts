import { AudioNode } from "./audio-node";
import { ImageNode } from "./image-node";
import { VideoNode } from "./video-node";
import { TextNode } from "./text-node";
import { StoryboardNode } from "./storyboard-node";
import { VideoCompositionNode } from "./video-composition-node";
import { BackgroundNode } from "./background-node";
import { DirectorDeskNode } from "./director-desk-node";
import { AssetCardNode } from "./asset-card-node";
import { ScriptNode } from "./script-node";

export const nodeTypes = {
  audio: AudioNode,
  image: ImageNode,
  video: VideoNode,
  text: TextNode,
  script: ScriptNode,
  storyboard: StoryboardNode,
  videoComposition: VideoCompositionNode,
  directorDesk: DirectorDeskNode,
  assetCard: AssetCardNode,
  background: BackgroundNode,
};
