import { Image, List, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";
import type { Part } from "./PlaybackSession";
import { compactCount, type Video } from "./VideoRow";

type Lesson = { id: string; title: string; subtitle: string; label: string; playable: boolean };
export type CourseInfo = { id: string; status: string; lessons: Lesson[] };

export function CourseIntro(props: {
  course: CourseInfo; video: Video; description: string; views?: number | null;
  parts: Part[]; current?: Part; select: (part: Part) => void;
}) {
  const available = new Map(props.parts.map(part => [part.episodeId, part]));
  const summary = () => [props.course.status, props.views != null && compactCount(props.views) + " 次播放"]
    .filter(Boolean).join("  ·  ");
  return <>
    {!props.current && props.video.cover && <Image src={props.video.cover}
      style={{ width: "100%", maxHeight: 320, aspectRatio: 16 / 9, objectFit: "contain", borderRadius: 10 }} />}
    <View style={{ gap: 6 }}>
      <Text style={{ color: color.text, fontSize: 18, fontWeight: "600", lineHeight: 24 }}>{props.video.title}</Text>
      {!!summary() && <Text style={{ color: color.secondary, fontSize: 13 }}>{summary()}</Text>}
      {!!props.description && <Text style={{ color: color.secondary, fontSize: 14, lineHeight: 20 }}>{props.description}</Text>}
      {!props.current && <Text style={{ color: color.accent }}>
        {props.parts.length ? "所选课时暂不可播放" : "暂无可播放的课时"}
      </Text>}
    </View>
    <Text style={{ color: color.text, fontWeight: "600", fontSize: 16 }}>课程目录</Text>
    <List each={props.course.lessons} keyExtractor={(lesson) => lesson.id} viewport="parent" estimatedItemSize={72}>
      {(lesson) => {
        const part = () => available.get(lesson().id);
        const current = () => props.current?.episodeId === lesson().id;
        const enabled = () => !!part() && lesson().playable;
        const note = () => [lesson().subtitle, lesson().label || (!enabled() && "暂不可播放")].filter(Boolean).join("  ·  ");
        return <Button accessibilityLabel={lesson().title} accessibilityDescription={note()}
          selected={current()} disabled={!enabled()} onPress={() => { if (enabled()) props.select(part()!); }}
          style={{ paddingVertical: 10, gap: 5, borderBottomWidth: 1, borderBottomColor: color.divider, minHeight: 48 }}
          activeStyle={{ opacity: 0.7 }} hoverStyle={{ backgroundColor: color.surface }}>
          <Text style={{ fontSize: 15, lineHeight: 21, numberOfLines: 2,
            color: current() ? color.accent : enabled() ? color.text : color.secondary }}>{lesson().title}</Text>
          {!!note() && <Text style={{ fontSize: 12, numberOfLines: 1, color: color.secondary }}>{note()}</Text>}
        </Button>;
      }}
    </List>
  </>;
}
