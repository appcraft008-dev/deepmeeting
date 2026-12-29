"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { chapters, clips, sampleTitle } from "@/lib/sampleMeeting";
import siteCopy from "./siteCopy.json";
import workspaceCopy from "./workspaceCopy.json";
import s from "./home.module.css";

export default function MeetingDemo({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const labels = siteCopy[locale];
  const w = workspaceCopy[locale];
  const steps = [labels["site.recordTab"], labels["site.transcriptTab"], labels["site.minutesTab"], labels["site.playTab"]];
  const sample = w["library.sample"] + " · " + labels.sample;
  const section = useRef<HTMLElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const [clip, setClip] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, speaker, quote] = clips[clip];
  const finished = step === steps.length - 1;

  useEffect(() => {
    const audio = player.current!;
    let firstView = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (firstView && window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPaused(true);
      firstView = false;
      setVisible(entry.isIntersecting);
    });
    observer.observe(section.current!);
    return () => { observer.disconnect(); audio.pause(); };
  }, []);

  useEffect(() => {
    if (!visible || paused || finished) return;
    const timer = window.setTimeout(() => setStep(step + 1), 3000);
    return () => window.clearTimeout(timer);
  }, [visible, paused, finished, step]);

  function listen(index: number) {
    if (playing && clip === index) {
      player.current!.pause();
      return;
    }
    setStep(steps.length - 1);
    setClip(index);
    const audio = player.current!;
    if (index !== clip) audio.src = "/workspace/sample-" + index + ".mp3";
    void audio.play().catch(() => { setPlaying(false); });
  }

  function timestamp(index: number) {
    return <button key={index} onClick={() => listen(index)}
      aria-current={finished && clip === index} aria-pressed={playing && clip === index}>
      <span aria-hidden="true">{playing && clip === index ? "Ⅱ" : "▶"}</span> {clips[index][0]}
    </button>;
  }

  return <>
    <section id="features" ref={section} className={s.demo} aria-label={sample}>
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
        <div className={s.scene}>
          <small>●　{w["library.sample"]} · {steps[step]}</small>
          <div lang="zh-CN">
            <strong><i>{speaker[0]}</i>{speaker}　{time}</strong>
            <blockquote>{quote}</blockquote>
          </div>
          <audio ref={player} preload="none" src="/workspace/sample-0.mp3"
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
          <button onClick={() => listen(clip)}
            aria-label={(playing ? w["capture.pause"] : steps[3]) + " " + time}>
            <span>{playing ? "Ⅱ" : "▶"}</span>
            <span className={s.bars} aria-hidden="true">
              {Array.from({ length: 84 }, (_, i) => <i key={i} style={{ height: (12 + i * 37 % 85) + "%" }} />)}
            </span>
          </button>
        </div>
        <div className={s.paper} lang="zh-CN">
          <h3>{sampleTitle}</h3>
          <p>会议录音　·　3 位发言人　·　38 分 24 秒</p>
          {step === 0 && <><p><b>正在讨论</b>新版首页怎样让用户更快找到录音和上传入口？</p>
            <p><b>参会人</b>陈远、林楠、发言人 3</p></>}
          {step === 1 && clips.map(([stamp, name, text]) =>
            <p key={stamp}><b>{name}　{stamp}</b>{text}</p>)}
          {step === 2 && chapters.map(chapter => <div key={chapter.title}>{chapter.title}</div>)}
          {finished && chapters.slice(3).map(chapter =>
            <p key={chapter.title}><b>{chapter.title}</b>{chapter.body} {chapter.sources.map(timestamp)}</p>)}
        </div>
      </div>
      <small>{labels["site.replay"]} · {labels.sample}</small>
    </section>
    {children}
    <section className={s.document} aria-labelledby="sample-heading">
      <div>
        <h2 id="sample-heading">{labels["info.formal"]}<br />{labels["info.listen"]}</h2>
        <p>{labels["info.chapters"]}</p>
        <a href="/sample/minutes.docx" download>↓ {w["library.sample"]} Word (.docx)</a>
      </div>
      <article lang="zh-CN">
        <header>DeepMeeting <span lang={locale}>{w["library.sample"]}</span></header>
        <h3>{sampleTitle}</h3>
        {chapters.map(({ title, body, sources }) =>
          <section key={title}>
            <h4>{title}</h4>
            <p>{body} {sources.map(timestamp)}</p>
            {finished && sources.includes(clip) && <blockquote>{speaker}　{time}　“{quote}”</blockquote>}
          </section>)}
      </article>
    </section>
  </>;
}
