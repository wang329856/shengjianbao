import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseMeetingHints } from '../../src/lib/meeting-hints';
import { ConfidenceDot } from '../../src/components/ConfidenceIndicator';
import { AgentIcon } from '../../src/components/AgentIcon';

test('热词与百炼分隔规则一致，保留英文词组', () => {
  expect(parseMeetingHints('术语，术语、阿明,项目\r\nLM Studio')).toEqual({ words:['术语','阿明','项目','LM Studio'], ignored:0 });
  const list = Array.from({length:201}, (_,index)=>String(index));
  expect(parseMeetingHints([...list,'长'.repeat(31)].join(',')).ignored).toBe(2);
});

test('未评分显示空心圆，真实零分显示红色，低分模式排除未知和高分', () => {
  const dot = (score:number|null|undefined, problemsOnly=false) => renderToStaticMarkup(<ConfidenceDot confidence={score} problemsOnly={problemsOnly}/>);
  for (const score of [null,undefined,NaN,-1,2]) {
    expect(dot(score)).toContain('未评分');
    expect(dot(score,true)).toBe('');
  }
  expect(dot(0,true)).toContain('bg-red');
  expect(dot(0.4)).toContain('bg-orange');
  expect(dot(0.79,true)).toContain('bg-yellow');
  expect(dot(0.8,true)).toBe('');
  expect(dot(0.8)).toContain('bg-green');
});

test('七款 Agent 预设可离线区分并允许本机覆盖', () => {
  const cards=['agy','gemini','claude','codex','deepseek-harness','lm-studio','jan'].map(id=>renderToStaticMarkup(<AgentIcon id={id}/>));
  expect(new Set(cards).size).toBe(7);
  expect(cards.join('')).not.toContain('src=');
  expect(renderToStaticMarkup(<AgentIcon id="codex" override="data:image/png;base64,AA=="/>)).toContain('data:image/png');
});
