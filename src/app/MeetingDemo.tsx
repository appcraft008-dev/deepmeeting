"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { chapters, clips, sampleTitle } from "@/lib/sampleMeeting";
import siteCopy from "./siteCopy.json";
import workspaceCopy from "./workspaceCopy.json";
import s from "./home.module.css";

export default function MeetingDemo() {
  const { locale } = useI18n();
  const labels = siteCopy[locale];
  const w = workspaceCopy[locale];
  const steps = [labels["site.recordTab"], labels["site.transcriptTab"], labels["site.minutesTab"], labels["site.playTab"]];
  const title = locale === "en" ? "From a decision back to the recording" : locale === "zh-CN"
    ? "从一条决策，回听当时的原话" : labels["info.formal"] + " " + labels["info.listen"];
  const sample = w["library.sample"] + " · " + labels.sample;
  const section = useRef<HTMLElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const [clip, setClip] = useState(0);
  const finished = step === steps.length - 1;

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
    setStep(steps.length - 1);
    setClip(index);
    const audio = player.current!;
    audio.src = "/workspace/sample-" + index + ".mp3";
    void audio.play().catch(() => { /* Keep native playback controls available. */ });
  }

  return <section id="features" ref={section} className={s.demo} aria-labelledby="sample-heading">
    <h2 id="sample-heading">{title}</h2>
    <div className={s.timeline}>
      <ol>{steps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}>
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
      }}>{finished ? labels["trial.retry"] : paused ? w["capture.resume"] : w["capture.pause"]}</button>
    </div>
    <div className={s.example}>
      <div>
        <small>{sample}</small>
        <h3 lang="zh-CN">{sampleTitle}</h3>
        <audio className={step === 0 ? s.focused : undefined} ref={player} controls preload="none" src="/workspace/sample-0.mp3"
          aria-label={sample + " " + clips[clip][0]} onPlay={() => setStep(steps.length - 1)} />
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
        <a lang={locale} href="/sample/minutes.docx" download>↓ {w["library.sample"]} Word (.docx)</a>
      </article>
    </div>
  </section>;
}
