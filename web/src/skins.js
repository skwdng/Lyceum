/**
 * 皮肤：6 套主题 + 1 套默认（共 7 张卡）。
 * · 默认 = 现在的皮肤（米白纸感 + 蓝色主色），不写 data-skin，行为与之前完全一致；
 * · 其余 6 套只在 <html data-skin="..."> 上生效，样式全部在 themes.css 里；
 * · 选择存 localStorage（sy_skin），启动时在挂载前应用，避免首屏闪一下默认色。
 */
export const SKINS = [
  {
    id: 'default',
    name: '默认 · 纸白',
    desc: '现在的皮肤：米白纸感 + 蓝色主色',
    hint: '不改任何东西，恢复到这里最稳',
    sw: ['#f6f4ef', '#ffffff', '#2f5bea', '#1a1d24']
  },
  {
    id: 'chamber',
    name: '庭辩现场',
    desc: '胡桃木 + 黄铜 + 宋体，像一场开庭',
    hint: '正式、有仪式感；深色长文要盯对比度',
    sw: ['#1b1714', '#241e19', '#c9a227', '#ece2d4']
  },

  {
    id: 'paper',
    name: '纸上推演',
    desc: '米纸 + 印章红 + 楷体，便签与批注',
    hint: '和社区/教程最统一；移动端少用倾斜',
    sw: ['#f4eee2', '#fffdf6', '#b93b2e', '#221d17']
  },
  {
    id: 'radio',
    name: '深夜电台',
    desc: '午夜蓝 + 琥珀 + 玻璃，像一场直播',
    hint: '陪伴感和语音输入最搭；低端机少用模糊',
    sw: ['#0d0f1e', '#1c203a', '#ffb347', '#eef0fb']
  },
  {
    id: 'mono',
    name: '墨白',
    desc: '近白底 + 纯黑字 + 细线，投影时最清楚',
    hint: '无彩色；投到墙上对比最强',
    sw: ['#fafafa', '#ffffff', '#111111', '#575757']
  },
  {
    id: 'cyber',
    name: '赛博',
    desc: '深空底 + 青绿 + 品红，像一块终端屏',
    hint: '暗环境最好看；发光克制，不闪',
    sw: ['#070b12', '#101a28', '#35f0c0', '#ff5fa2']
  },
  {
    id: 'academy',
    name: '学院',
    desc: '海军蓝 + 米金 + 衬线标题，像校刊与讲堂',
    hint: '庄重、适合长文和复盘阅读',
    sw: ['#101a33', '#1a2748', '#d7b46a', '#f4ecd9']
  },
  {
    id: 'ink',
    name: '水墨 · 宣纸',
    desc: '宣纸米白 + 墨黑 + 赭石，标题宋体',
    hint: '最接近纸面；投影和打印都稳',
    sw: ['#f6f2e9', '#fffdf7', '#8a3b2c', '#1b1a17']
  },
  {
    id: 'inkdark',
    name: '水墨 · 夜山',
    desc: '近墨黑 + 石青 + 米白，像夜里看山',
    hint: '暗环境长文舒服；输入框描边已加粗',
    sw: ['#121517', '#1a1e21', '#7fa6b8', '#ece6d9']
  }
];

const KEY = 'sy_skin';

export function normalizeSkin(id) {
  return SKINS.some((s) => s.id === id) ? id : 'default';
}

/** 应用皮肤（default 会移除属性，等于完全回到原样）。 */
export function applySkin(id) {
  const skin = normalizeSkin(id);
  try {
    if (skin === 'default') document.documentElement.removeAttribute('data-skin');
    else document.documentElement.setAttribute('data-skin', skin);
    localStorage.setItem(KEY, skin);
  } catch (e) { /* 隐私模式等忽略 */ }
  return skin;
}

export function currentSkin() {
  try {
    return normalizeSkin(localStorage.getItem(KEY) || 'default');
  } catch (e) {
    return 'default';
  }
}

/** 启动时调用：只读存储并上屏，不再回写。 */
export function applySavedSkin() {
  const skin = currentSkin();
  try {
    if (skin === 'default') document.documentElement.removeAttribute('data-skin');
    else document.documentElement.setAttribute('data-skin', skin);
  } catch (e) { /* 忽略 */ }
}
