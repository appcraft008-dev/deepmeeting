"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { chapters, clips, sampleTitle } from "@/lib/sampleMeeting";
import s from "./home.module.css";

const copy = {
  en: {
    title: "From a decision back to the recording", sample: "Example · Mandarin · Synthesized audio",
    steps: ["Recording", "Transcript", "Minutes", "Check source"],
    pause: "Pause demo", resume: "Resume demo", replay: "Replay demo", download: "Download sample Word file",
  },
  zh: {
    title: "从一条决策，回听当时的原话", sample: "示例会议 · 普通话 · 合成音频",
    steps: ["录音", "逐字稿", "五章纪要", "核对原话"],
    pause: "暂停演示", resume: "继续演示", replay: "重播演示", download: "下载示例 Word",
  },
};

export default function MeetingDemo() {
  const { lang } = useI18n();
  const t = copy[lang];
  const section = useRef<HTMLElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const [clip, setClip] = useState(0);
  const finished = step === t.steps.length - 1;

  useEffect(() => {
    const audio = player.current!;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(section.current!);
    return () => { observer.disconnect(); audio.pause(); };
  }, []);

  useEffect(() => {
    if (!visible || paused || finished) return;
    const timer = window.setTimeout(() => setStep(step + 1), 3000);
    return () => window.clearTimeout(timer);
  }, [visible, paused, finished, step]);

  function listen(index: number) {
    setStep(t.steps.length - 1);
    setClip(index);
    const audio = player.current!;
    audio.src = "/workspace/sample-" + index + ".mp3";
    void audio.play().catch(() => { /* Keep native playback controls available. */ });
  }

  return <section ref={section} className={s.demo} aria-labelledby="sample-heading">
    <h2 id="sample-heading">{t.title}</h2>
    <div className={s.timeline}>
      <ol>{t.steps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}>
        <b>{index + 1}</b> {label}
      </li>)}</ol>
      <button onClick={() => {
        if (finished) {
          player.current!.pause();
          player.current!.src = "/workspace/sample-0.mp3";
          setClip(0);
          setStep(0);
          setPaused(false);
        } else setPaused(!paused);
      }}>{finished ? t.replay : paused ? t.resume : t.pause}</button>
    </div>
    <div className={s.example}>
      <div>
        <small>{t.sample}</small>
        <h3 lang="zh-CN">{sampleTitle}</h3>
        <audio className={step === 0 ? s.focused : undefined} ref={player} controls preload="none" src="/workspace/sample-0.mp3"
          aria-label={t.sample + " " + clips[clip][0]} onPlay={() => setStep(t.steps.length - 1)} />
        <div lang="zh-CN">{clips.map(([time, speaker, text], i) =>
          <button key={time} onClick={() => listen(i)} aria-current={finished && clip === i}
            className={step === 1 ? s.focused : undefined}>
            <strong>▷ {time}　{speaker}</strong>{text}
          </button>)}</div>
      </div>
      <article lang="zh-CN">
        {chapters.map(({ title, body, sources }) =>
          <section key={title} className={step === 2 || (finished && sources.includes(clip)) ? s.focused : undefined}>
            <h3>{title}</h3>
            <p>{body}{sources.map(i => <button key={i} onClick={() => listen(i)}
              aria-current={finished && i === clip}>▷ {clips[i][0]}</button>)}</p>
          </section>)}
        <a lang={lang} href="/sample/minutes.docx" download>↓ {t.download}</a>
      </article>
    </div>
  </section>;
}
