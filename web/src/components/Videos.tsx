import { useState } from 'react';
import type { Video } from '../api';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

/** Identifiant YouTube d'une vidéo isolée ; `null` pour une playlist (aucun lecteur intégré possible). */
function youtubeId(url: string): string | null {
  const m = /[?&]v=([A-Za-z0-9_-]{6,})/.exec(url) ?? /youtu\.be\/([A-Za-z0-9_-]{6,})/.exec(url);
  return m?.[1] ?? null;
}

/**
 * Une vidéo externe : sa miniature, puis le lecteur YouTube seulement si on clique.
 * L'aperçu évite de charger trois iframes à l'ouverture d'une fiche, et le lecteur
 * est en mode « nocookie » : rien n'est déposé tant qu'on n'a pas demandé la lecture.
 */
function VideoCard({ v }: { v: Video }) {
  const [playing, setPlaying] = useState(false);
  const id = youtubeId(v.url);
  const meta = [v.channel, v.minutes ? `${v.minutes} min` : '', v.lang && v.lang !== 'fr' ? v.lang.toUpperCase() : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <article className="video-card">
      {id && playing ? (
        <div className="video-card__thumb">
          <iframe
            className="video-card__embed"
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
            title={v.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ) : id ? (
        <button
          type="button"
          className="video-card__thumb video-card__thumb--play"
          onClick={() => setPlaying(true)}
          aria-label={`Lire la vidéo : ${v.title}`}
        >
          <img
            src={`https://i.ytimg.com/vi/${id}/hq720.jpg`}
            alt=""
            width={1280}
            height={720}
            loading="lazy"
            decoding="async"
            /* Toutes les vidéos n'ont pas de miniature 720p : on retombe sur la 16/9 de base,
               qui existe toujours, plutôt que de laisser une vignette cassée. */
            onError={(e) => {
              const img = e.currentTarget;
              if (img.dataset.repli) return;
              img.dataset.repli = '1';
              img.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
            }}
          />
          <span className="video-card__disc" aria-hidden>
            <Icon name="play" />
          </span>
        </button>
      ) : (
        <span className="video-card__thumb video-card__thumb--list">
          <span className="video-card__disc" aria-hidden>
            <Icon name="play" />
          </span>
        </span>
      )}

      <div className="video-card__body">
        <p className="video-card__title">{v.title}</p>
        {meta && <p className="video-card__meta">{meta}</p>}
        {v.why && <Markdown className="md--toc video-card__why">{v.why}</Markdown>}
        <a className="video-card__link" href={v.url} target="_blank" rel="noreferrer noopener">
          <Icon name="external" />
          {id ? 'Voir sur YouTube' : 'Ouvrir la playlist'}
        </a>
      </div>
    </article>
  );
}

/** Les vidéos qui aident à comprendre une fiche : elles complètent le support, elles ne le remplacent pas. */
export function Videos({ videos }: { videos: Video[] }) {
  if (!videos.length) return null;
  return (
    <section className="videos" aria-labelledby="videos-title">
      <h2 id="videos-title" className="videos__title">
        <Icon name="play" />
        Pour comprendre
      </h2>
      <p className="videos__hint">
        Des vidéos externes pour revoir ce point autrement. Elles ne remplacent pas le support : la référence reste la
        page du PDF citée plus haut.
      </p>
      <ul className="video-grid">
        {videos.map((v) => (
          <li key={v.url}>
            <VideoCard v={v} />
          </li>
        ))}
      </ul>
    </section>
  );
}
