import { describe, expect, it } from 'vitest';
import { parseYoutubeLink, parseYoutubeTime, YoutubeInspectResponse } from './youtube';

const ID = 'dQw4w9WgXcQ';

describe('YouTube links', () => {
  it('reads the links people copy', () => {
    for (const link of [
      ID,
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}&list=PL123&index=2`,
      `http://m.youtube.com/watch?feature=share&v=${ID}`,
      `https://music.youtube.com/watch?v=${ID}&si=abc`,
      `https://youtu.be/${ID}`,
      `https://youtu.be/${ID}?si=AbCdEf`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/embed/${ID}?rel=0`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `https://www.youtube.com/live/${ID}?feature=shared`,
      `www.youtube.com/watch?v=${ID}`,
      `youtu.be/${ID}`,
      `  https://youtu.be/${ID}  `,
    ]) {
      expect(parseYoutubeLink(link), link).toEqual({ videoId: ID });
    }
  });

  it('takes the start from the link', () => {
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=42`)).toEqual({
      videoId: ID,
      startMs: 42_000,
    });
    expect(parseYoutubeLink(`https://www.youtube.com/watch?v=${ID}&t=1m30s`)).toEqual({
      videoId: ID,
      startMs: 90_000,
    });
    expect(parseYoutubeLink(`https://www.youtube.com/embed/${ID}?start=75`)).toEqual({
      videoId: ID,
      startMs: 75_000,
    });
    expect(parseYoutubeLink(`https://www.youtube.com/watch?v=${ID}#t=1h2m3s`)).toEqual({
      videoId: ID,
      startMs: 3_723_000,
    });
    // A start of 0 or a broken one is no start.
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=0`)).toEqual({ videoId: ID });
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=soon`)).toEqual({ videoId: ID });
  });

  it('refuses anything else', () => {
    for (const link of [
      '',
      'dQw4w9WgXc',
      'dQw4w9WgXcQQ',
      'https://www.youtube.com/',
      'https://www.youtube.com/watch?v=short',
      `https://www.youtube.com/channel/${ID}`,
      `https://vimeo.com/${ID}`,
      `https://youtube.com.evil.example/watch?v=${ID}`,
      `https://evil.example/?v=${ID}&youtube.com`,
      `javascript:alert(1)//youtu.be/${ID}`,
      `ftp://youtu.be/${ID}`,
    ]) {
      expect(parseYoutubeLink(link), link).toBeNull();
    }
  });

  it('reads times like YouTube writes them', () => {
    expect(parseYoutubeTime('90')).toBe(90_000);
    expect(parseYoutubeTime('90s')).toBe(90_000);
    expect(parseYoutubeTime('2m')).toBe(120_000);
    expect(parseYoutubeTime('1h0m5s')).toBe(3_605_000);
    expect(parseYoutubeTime('')).toBeNull();
    expect(parseYoutubeTime('1:30')).toBeNull();
  });

  it('describes what the server found out', () => {
    expect(YoutubeInspectResponse.parse({ status: 'ok', title: 'T', author: 'A' })).toEqual({
      status: 'ok',
      title: 'T',
      author: 'A',
    });
    expect(YoutubeInspectResponse.safeParse({ status: 'ok' }).success).toBe(false);
    expect(YoutubeInspectResponse.parse({ status: 'notEmbeddable' })).toEqual({
      status: 'notEmbeddable',
    });
  });
});
