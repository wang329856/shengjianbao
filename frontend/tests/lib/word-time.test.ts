import {expect,test} from 'bun:test';
import {estimateSplitTime} from '../../src/components/MeetingDetails/transcript-edit-api';

test('匹配原文时使用真实词时间，编辑、损坏或不匹配时安全回退',()=>{
  const segment={id:'one',speaker:null,text:'录音测试',audioStartTime:2,audioEndTime:6,recognition:JSON.stringify({raw:'录音测试',words:[{text:'录音',start:2,end:2.7},{text:'测试',start:2.7,end:6}]})};
  expect(estimateSplitTime(segment.text,2,segment)).toBe('2.700');
  expect(estimateSplitTime('声音测试',2,segment)).toBe('4.000');
  expect(estimateSplitTime(segment.text,2,{...segment,recognition:'bad'})).toBe('4.000');
});
