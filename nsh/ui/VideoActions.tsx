import { View } from "nsh";
import { Action } from "./Controls";
import type { Contact } from "./DirectSession";
import { FavoriteEditor } from "./Library";
import type { Inbox } from "./Messages";
import type { Video } from "./VideoRow";
import { VideoSharing } from "./VideoSharing";
import { AddWatchLater } from "./WatchLater";

export type VideoPanel = "favorite" | "share" | null;

type Props = {
  aid: string; authorId: string | null; video: Video;
  revision: number; inbox: Inbox;
  panel: VideoPanel; setPanel: (panel: VideoPanel) => void;
  openChat: (owner: Inbox, contact: Contact) => void;
};

// Mounted per video and main-account revision, independently of part and quality changes.
export function VideoActions(props: Props) {
  const { aid, authorId, video, revision, inbox } = props;
  const toggle = (panel: VideoPanel) => props.setPanel(props.panel === panel ? null : panel);
  return (
    <View style={{ gap: 8, alignItems: "flex-start" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
        <Action label={props.panel === "favorite" ? "关闭收藏" : "收藏到…"} run={() => toggle("favorite")} />
        <AddWatchLater aid={aid} revision={revision} />
        {authorId && <Action label={props.panel === "share" ? "收起分享" : "私信分享"} run={() => toggle("share")} />}
      </View>
      {props.panel === "share" && authorId && <VideoSharing direct={inbox.direct} card={{
        aid, authorId, title: video.title, author: video.author, cover: video.cover,
      }} openChat={(contact) => props.openChat(inbox, contact)} />}
      {props.panel === "favorite" && <FavoriteEditor aid={aid} revision={revision} />}
    </View>
  );
}
