"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { languages, type Language } from "@/lib/workspaceLanguage";
import { clips } from "@/lib/sampleMeeting";
import siteCopy from "./siteCopy.json";
import workspaceCopy from "./workspaceCopy.json";
import { Brand } from "./PageFrame";
import s from "./home.module.css";

export function SiteNavigation() {
  const { locale, setLang } = useI18n();
  const t = siteCopy[locale];
  return <>
    <nav className={s.sections}>
      <a href="#features">{t["site.features"]}</a>
      <a href="#cases">{t["site.uses"]}</a>
      <a href="#pricing">{t["site.pricing"]}</a>
      <a href="#faq">{t["site.faq"]}</a>
    </nav>
    <select aria-label={workspaceCopy[locale].language} value={locale}
      onChange={event => setLang(event.target.value as Language)}>
      {Object.entries(languages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
  </>;
}

const cases = [
  { title: "info.weekly", description: "info.tasks", image: "weekly", time: clips[2][0], quote: clips[2][2],
    result: "林楠在周五前发出新版工作台设计稿，供团队评审。" },
  { title: "info.interview", description: "info.need", image: "interview", time: "08:16",
    quote: "我们三个时区很难凑齐。第二天早上，我只想知道昨晚定了什么，哪些事得我接着做。",
    result: "跨时区团队希望在上班时快速查看会议决策和自己负责的任务。" },
  { title: "info.training", description: "info.points", image: "training", time: "12:40",
    quote: "别先问他喜不喜欢。请他讲讲上一次用这个功能是什么时候，当时遇到了什么问题。",
    result: "先询问最近一次真实使用经历，了解当时的具体问题，再讨论偏好。" },
] as const;

export function SiteSections({ offer, paymentsEnabled }: { offer: string; paymentsEnabled: boolean }) {
  const { locale } = useI18n();
  const t = siteCopy[locale];
  const w = workspaceCopy[locale];
  const dialog = useRef<HTMLDialogElement>(null);
  const [example, setExample] = useState<(typeof cases)[number]>(cases[0]);
  const [expanded, setExpanded] = useState(0);
  const questions = [
    [t.record, t["info.device"]],
    [t.upload, t["info.convert"]],
    [t.check, t["info.chapters"]],
    [t["faq.when"], offer],
    [t["faq.names"], t["faq.rename"]],
    [t["faq.who"], t["faq.privacy"]],
    [t["faq.expiry"], t.expiry],
  ];

  return <div className={s.site}>
    <section id="cases">
      <h2>{t["info.uses"]}</h2>
      <div className={s.cases}>
        {cases.map(item => <article key={item.image}>
          <div style={{ backgroundImage: "url(/workspace/" + item.image + ".svg)" }} />
          <h3>{t[item.title]}</h3>
          <p>{t[item.description]}</p>
          <button aria-haspopup="dialog" aria-label={t["info.view"] + " · " + t[item.title]} onClick={() => {
            setExample(item);
            dialog.current!.showModal();
          }}>{t["info.view"]} ›</button>
        </article>)}
      </div>
      <dialog ref={dialog} aria-labelledby="case-title">
        <h3 id="case-title">{t[example.title]} · {w["library.sample"]}</h3>
        <blockquote lang="zh-CN">{example.time}　“{example.quote}”</blockquote>
        <p lang="zh-CN">{example.result}</p>
        <button onClick={() => dialog.current!.close()}>{w["common.close"]}</button>
      </dialog>
    </section>
    <section id="pricing" className={s.offer}>
      <h2>{t["site.pricing"]}</h2>
      <div className={s.plan}>
        <div>
          <h3>{t["info.tagline"]}</h3>
          <strong>{paymentsEnabled ? "€3.99" : w["usage.free"]}</strong>
          {paymentsEnabled && <span>{t["site.once"]}</span>}
          <a href="#start">{t["site.start"]}</a>
        </div>
        <div>
          <h3>{t["faq.when"]}</h3>
          <p>{offer}</p>
          <h3>{t.check}</h3>
          <p>{t["info.chapters"]}</p>
        </div>
      </div>
    </section>
    <section id="faq" className={s.faq}>
      <h2>{t["site.faq"]}</h2>
      {questions.map(([question, answer], i) => <div key={i} id={"question-" + i}>
        <h3><button aria-expanded={expanded === i} aria-controls={"answer-" + i}
          onClick={() => setExpanded(expanded === i ? -1 : i)}>{question}</button></h3>
        <p id={"answer-" + i} hidden={expanded !== i}>{answer}</p>
      </div>)}
    </section>
    <div className={s.banner}>
      <h2>{t["site.focus"]} {t["site.notes"]}</h2>
      <a href="#start">{t["site.start"]}</a>
    </div>
    <nav className={s.links}>
      <div><Brand /><p>{t["info.tagline"]}</p></div>
      <div><h3>{t["info.product"]}</h3><a href="#features">{t["site.features"]}</a><a href="#pricing">{t["site.pricing"]}</a></div>
      <div><h3>{t["info.resources"]}</h3><a href="#cases">{t["site.uses"]}</a><a href="#faq">{t["site.faq"]}</a></div>
      <div><h3>{t["info.trust"]}</h3>
        <a href="#question-5" onClick={() => setExpanded(5)}>{t["faq.who"]}</a>
        <a href="#question-6" onClick={() => setExpanded(6)}>{t["faq.expiry"]}</a>
      </div>
      <a href="#top">↑ {t["info.top"]}</a>
    </nav>
  </div>;
}
