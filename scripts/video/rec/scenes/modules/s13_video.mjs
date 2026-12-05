/**
 * brief 13 · 视频板块（#/video）
 *
 * 本地 H2 的种子数据指向 w3schools 演示 mp4（外网 403、poster 为 null），卡片会整块发黑，
 * 所以这条素材走**线上只读**实例（只 nav、看流、hover、进详情，不登录、不点赞、不发帖）：
 *   node run.mjs modules\s13_video --base=http://120.24.204.138:8787/siyige/v2/index.html --port=9411
 *
 * 注意 `<video>` 那一层：headless 的截图/录屏抓不到视频合成层，会整块发黑，
 * 所以录之前用 canvas 镜像一份同一路解码画面（见 _lib.mjs 的 mirrorVideos，真浏览器不需要）。
 */
import {
  newCursor, primeCursor, glide, hoverSel, scrollInSmooth, shot,
  cleanCastFrames, mirrorVideos, waitFor, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },

  async run(ctx, { results }) {
    const online = !/127\.0\.0\.1|localhost/.test(ctx.base);
    console.log('  素材来源: ' + (online ? '线上只读 ' + ctx.base : '本地 H2（无封面，仅参考）'));

    await ctx.nav('#/video', { wait: 2600 });
    if (!(await waitFor(ctx, `document.querySelectorAll('.vslide').length > 0`, { timeout: 12000 }))) {
      throw new Error('视频列表没渲染');
    }
    const n = await ctx.cdp.ev(`document.querySelectorAll('.vslide').length`);
    console.log('  slides: ' + n);

    await mirrorVideos(ctx);
    await sleep(1200);
    const state = await ctx.cdp.ev(`(()=>{const v=document.querySelector('.vslide video');return v?JSON.stringify({rs:v.readyState,paused:v.paused,w:v.videoWidth,h:v.videoHeight,mirror:!!v.__mirror}):'no-video'})()`);
    console.log('  第一张卡: ' + state);

    const cur = newCursor(1500, 600);
    await primeCursor(ctx, cur);
    results.shots.push(await shot(ctx, '13-video-feed'));

    await ctx.startCast('13-video');

    // 看一会儿流（画面本身在动）
    await glide(ctx, cur, 1260, 690, 900);
    await sleep(1100);

    // hover 右侧动作条 + 标题
    await hoverSel(ctx, cur, '.vslide .vside button', 620);
    await sleep(600);
    results.shots.push(await shot(ctx, '13-video-hover'));

    // 打开评论/详情抽屉（只读）
    const side = await ctx.rectOf('.vslide .vside button:nth-child(2)');
    if (side) {
      await glide(ctx, cur, side.x, side.y, 460);
      await ctx.clickAt(side.x, side.y);
      await sleep(1000);
      const sheet = await ctx.cdp.ev(`!!document.querySelector('.vsheet')`);
      console.log('  详情抽屉: ' + sheet);
      if (sheet) {
        results.shots.push(await shot(ctx, '13-video-detail'));
        await ctx.cdp.ev(`(()=>{const b=[...document.querySelectorAll('.vsheet button')].find(x=>x.textContent.trim()==='关闭');if(b)b.click();return 1})()`);
      }
      await sleep(400);
    }

    // 顺着流滑到下一张
    await scrollInSmooth(ctx, '.vfeed', 1080, 900);
    await sleep(900);
    await mirrorVideos(ctx);
    await sleep(450);

    const cast = await ctx.stopCast('../13-video.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);
    console.log('  13-video ok: ' + cast.file);
  }
};
