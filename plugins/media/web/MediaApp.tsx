import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { mediaManifest } from "./manifest";

/**
 * v1 del plugin Media: niente pannello laterale, si lavora in chat sul catalogo,
 * sulle raccolte e sui canali seguiti.
 */
export default function MediaApp() {
  return <AppWorkspace manifest={mediaManifest} hitlRenderers={{}} />;
}
