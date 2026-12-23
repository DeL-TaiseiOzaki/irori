import assert from 'node:assert/strict';
import test from 'node:test';
import { remoteImageBytes } from '../src/domain/remote-control';
import { replyImages } from '../src/domain/reply-images';
import { phoneImage } from '../src/host/phone-image';

test('the images a reply shows are named as its Markdown means them', () => {
  assert.deepEqual(
    replyImages(
      '![a](figures/a.png) [not](one.png) ![](b\\_1.png "title") ![c \\] d](<my figure.png>)\n![e](plot(1).png)![f]( /abs/f.png )',
    ),
    ['figures/a.png', 'b_1.png', 'my figure.png', 'plot(1).png', '/abs/f.png'],
  );
  assert.deepEqual(replyImages('No image, ![unfinished](a'), ['a']);
});

const png = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  return bytes;
};

test('a phone receives a small image as it is and a large one drawn smaller', () => {
  const never = () => assert.fail('Drawn again');
  const small = png(100);
  assert.deepEqual(phoneImage(small, 'a.png', never), {
    type: 'image/png',
    data: Buffer.from(small).toString('base64'),
  });
  const tried: number[] = [];
  const sent = phoneImage(png(remoteImageBytes + 1), 'a.png', (_bytes, longest, type) => {
    tried.push(longest);
    assert.equal(type, 'image/png');
    return png(longest > 1000 ? remoteImageBytes + 1 : 50);
  });
  assert.deepEqual(tried, [1600, 1200, 800]);
  assert.equal(Buffer.from(sent!.data, 'base64').length, 50);
  assert.equal(
    phoneImage(png(remoteImageBytes + 1), 'a.png', () => undefined),
    undefined,
  );
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(phoneImage(svg, 'a.svg', never), undefined);
  assert.throws(() => phoneImage(new TextEncoder().encode('words'), 'a.png', never));
});
