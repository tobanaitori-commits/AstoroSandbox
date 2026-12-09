// 右クリックやボタン・キーから出すメニュー（ADR 0014 §2.1）。
// 電磁界シミュレータ（同じ開発者のツール）の src/view/context-menu.ts から移植し、操作感をそろえる。挙動は移植元と同じ。
// 変更点：文言（「見つかりません」）は呼び出し側が i18n で作って渡す（§15 ルール 4）。キーの表記（macOS の ⌘ など）は shortcutLabel。
//
// 右クリックやボタンから出すメニュー。
// 項目は、押すもの（action）、サブメニュー（children）、見出し（header）、区切り（'separator'）、検索の欄（search、いちばん上だけ）の 5 種。
// 押すものには、チェックの印（checked。true / false を渡した項目のあるメニューは、左に印の列をとる）、キーの案内
// （shortcut。右の列に出す。ラベルの中に「（W）」などと書かない）、押せない（disabled）、補足の一言（hint。ラベルの下に小さく）を付けられる。
// マウスでは、サブメニューはカーソルを載せるかクリックで開く。キーボードでは ↑↓ で選び、→ / Enter でサブメニューを開き、
// ← で閉じ、Enter で押す、Esc で閉じる（メニューが開いている間だけ、ほかのキー操作より先に受ける）。Tab と Shift+Tab は ↓ と ↑ と同じで、
// メニューの外へフォーカスを出さない。押せるものには、検索だけに使う別の言葉（keywords。R・resistor など、画面には出さない）を付けられる。
// メニューの外を押す・ホイール・窓の大きさを変える・窓からフォーカスが外れると閉じる。

/** macOS（と iPad・iPhone）か。キーの表記を ⌘ にし、Ctrl+クリックを右クリックとみなす */
export const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent,
  );

/** メニューに出すキーの表記を、その機械の書き方にする（macOS：Ctrl+ → ⌘、Shift+ → ⇧、Alt+ → ⌥、Delete → ⌫） */
export function shortcutLabel(s: string, mac = IS_MAC): string {
  if (!mac) return s;
  return s.replace(/Ctrl\+/g, '⌘').replace(/Shift\+/g, '⇧').replace(/Alt\+/g, '⌥').replace(/^Delete$/, '⌫');
}

/** Shift+F10 か ContextMenu キー（ほかの修飾キーなし）：キーボードで右クリックのメニューを出す */
export function isMenuKey(e: KeyboardEvent): boolean {
  return (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/**
 * カーソルを載せてから、開いているサブメニューを切り替える・閉じるまでの待ち [ms]。開いたサブメニューの下の方へ斜めに動かすとき、
 * 途中で隣の項目をかすめても切り替わらないように。サブメニューが開いていなければ待たずに開く
 */
const HOVER_DELAY = 150;

export type MenuItem =
  | { label: string; action: () => void; danger?: boolean; checked?: boolean; shortcut?: string; disabled?: boolean; hint?: string; keywords?: string }
  | { label: string; children: MenuItem[]; hint?: string; disabled?: boolean }
  | { header: string }
  /**
   * 検索の欄（いちばん上のメニューだけ）。開くとカーソルが入り、打った言葉を含む項目をサブメニューの中まで探して、
   * 「まとまり › …」の補足を付けて平らに並べる。↓ で候補へ、Enter で先頭の候補を押す
   */
  | { search: string }
  | 'separator';

/** 検索の比べ方: 全角・半角と大文字・小文字をそろえ、カタカナをひらがなにし、空白を除く */
export function searchKey(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '');
}

/** 検索の候補: items の中の押せる項目（サブメニューの中も）のうち、ラベル・補足・まとまりの名前に、言葉をすべて含むもの */
export function searchMenu(items: MenuItem[], query: string, limit = 40): MenuItem[] {
  const words = query.split(/\s+/).map(searchKey).filter(Boolean);
  if (!words.length) return [];
  const out: MenuItem[] = [];
  const walk = (list: MenuItem[], path: string[]): void => {
    for (const it of list) {
      if (out.length >= limit) return;
      if (typeof it !== 'object' || 'header' in it || 'search' in it || it.disabled) continue;
      if ('children' in it) {
        walk(it.children, [...path, it.label]);
        continue;
      }
      const hay = searchKey([...path, it.label, it.hint ?? '', it.keywords ?? ''].join(' '));
      // 英数字 1 文字（R・C・L など回路の記号）は、別の言葉か名前の区切りとぴったり同じときだけ（r を含む名前を全部出さない）
      const tokens = new Set([it.label, it.keywords ?? ''].join(' ').split(/[\s（）()・、,/]+/).map(searchKey).filter(Boolean));
      if (!words.every((w) => (/^[a-z0-9]$/.test(w) ? tokens.has(w) : hay.includes(w)))) continue;
      const where = path.join(' › ');
      out.push({ ...it, hint: where && it.hint ? `${where}・${it.hint}` : where || it.hint });
    }
  };
  walk(items, []);
  return out;
}

export class ContextMenu {
  private root: HTMLDivElement;
  private activeSubmenus: HTMLDivElement[] = [];
  private activeButtons: HTMLButtonElement[] = [];
  /** カーソルを載せたときの、待ってから行う切り替え（サブメニューに入ったら取り消す） */
  private hoverTimer: number | undefined;

  /** 検索で何も見つからないときの見出し（i18n 済みの文言） */
  notFoundLabel = '—';

  constructor(private readonly parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'context-menu';
    this.root.setAttribute('role', 'menu');
    parent.appendChild(this.root);
    // メニューの外を押すと閉じる。閉じるための押し下げは下の画面へ渡さない（基板エディタのビアや部品の道具で、
    // 閉じたつもりのクリックで置いてしまわないよう。capture で、キャンバスより先に受ける）
    window.addEventListener('pointerdown', (e) => {
      if (!this.visible) return;
      const target = e.target as Node;
      if (this.root.contains(target)) return;
      if (this.activeSubmenus.some((m) => m.contains(target))) return;
      this.close();
      // 右クリックは下の画面へ渡す（別の部品を右クリックしたら、1 回でその部品のメニューに切り替わるように）
      if (e.button === 2) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    // 下の画面が動く・大きさが変わる・窓から離れると、メニューが指すものとずれるので閉じる（メニューの中のホイールはスクロール）
    window.addEventListener('wheel', (e) => {
      if (!this.visible) return;
      const target = e.target as Node;
      if (this.root.contains(target) || this.activeSubmenus.some((m) => m.contains(target))) return;
      this.close();
    }, { capture: true, passive: true });
    // 検索の欄に打っている間は閉じない（タブレットでは、画面のキーボードが出ると窓の大きさが変わる）
    window.addEventListener('resize', () => {
      if (this.searchInput && document.activeElement === this.searchInput) return;
      this.close();
    });
    window.addEventListener('blur', () => this.close());
    // キー操作は、開いている間だけ、ほかの画面のキー操作より先に受ける（capture）
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** いちばん上のメニューの項目（検索の欄が、言葉を消したときに戻す） */
  private rootItems: MenuItem[] = [];
  /** いちばん上のメニューの検索の欄（なければ null） */
  private searchInput: HTMLInputElement | null = null;
  /** 開いた位置の y（検索で高さが変わったとき、ここを基準に画面の中へ置き直す） */
  private anchorY = 0;
  /** 段ごとのサブメニューの開いた向き（右の端で左へ開いたら、その先の段も左へ開いて、親に重ねない） */
  private dirs: ('right' | 'left')[] = [];

  show(x: number, y: number, items: MenuItem[]): void {
    this.closeSubmenus();
    this.rootItems = items;
    this.searchInput = null;
    this.root.style.minWidth = '';
    this.populateMenu(this.root, items, 0);
    this.root.style.display = 'block';
    // 画面の端では、はみ出さないように内側へ寄せる
    const w = this.root.offsetWidth, h = this.root.offsetHeight;
    this.root.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
    this.anchorY = y;
    this.root.style.top = `${Math.max(4, Math.min(y, window.innerHeight - h - 4))}px`;
    // 検索の欄があれば、開いてすぐ打てるようにする（日本語の変換もそのまま入る）。候補を絞っても幅が縮まないようにする
    const input = this.searchInput as HTMLInputElement | null;
    if (input) this.root.style.minWidth = `${w}px`;
    input?.focus();
  }

  /** 検索の欄の言葉で、欄の下の項目を入れ替える（欄は入れ替えないので、打っている途中のフォーカスと変換は切れない） */
  private filter(input: HTMLInputElement): void {
    this.closeSubmenus();
    while (input.nextSibling) input.nextSibling.remove();
    const q = input.value.trim();
    if (!q) {
      this.appendItems(this.root, this.rootItems.filter((it) => !(typeof it === 'object' && 'search' in it)), 0);
      this.reclamp();
      return;
    }
    const found = searchMenu(this.rootItems, q);
    this.appendItems(this.root, found.length ? found : [{ header: this.notFoundLabel }], 0);
    this.reclamp();
  }

  /** 高さが変わったあと、開いた位置を基準に、下の端からはみ出さないよう置き直す */
  private reclamp(): void {
    const h = this.root.offsetHeight;
    this.root.style.top = `${Math.max(4, Math.min(this.anchorY, window.innerHeight - h - 4))}px`;
  }

  private closeSubmenus(fromLevel = 0): void {
    while (this.activeSubmenus.length > fromLevel) {
      const sub = this.activeSubmenus.pop()!;
      sub.remove();
    }
    this.dirs.length = Math.min(this.dirs.length, fromLevel);
    while (this.activeButtons.length > fromLevel) {
      const btn = this.activeButtons.pop()!;
      btn.classList.remove('active');
      btn.setAttribute('aria-expanded', 'false');
    }
  }

  private openSubmenu(btn: HTMLButtonElement, items: MenuItem[], level: number): void {
    // 同じサブメニューがもう開いていれば、そのまま
    if (this.activeButtons[level] === btn && this.activeSubmenus[level]) return;
    this.closeSubmenus(level);
    if (items.length === 0) return;

    btn.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
    this.activeButtons.push(btn);

    const sub = document.createElement('div');
    sub.className = 'context-menu context-submenu';
    sub.setAttribute('role', 'menu');
    sub.addEventListener('contextmenu', (e) => e.preventDefault());
    // 開いたサブメニューに入ったら、親の段で待っている切り替えをやめる（斜めに動かす途中でかすめた項目に切り替えない）
    sub.addEventListener('pointerenter', () => this.cancelHover());
    this.populateMenu(sub, items, level + 1);
    this.parent.appendChild(sub);
    sub.style.display = 'block';

    const rect = btn.getBoundingClientRect();
    const subW = sub.offsetWidth, subH = sub.offsetHeight;

    // 水平位置: 親の段と同じ向き（いちばん上の段からは右）。その向きではみ出るときだけ反対へ
    const toRight = rect.right + 2, toLeft = rect.left - subW - 2;
    const fitsRight = toRight + subW <= window.innerWidth - 4, fitsLeft = toLeft >= 4;
    let dir: 'right' | 'left' = this.dirs[level - 1] ?? 'right';
    if (dir === 'right' && !fitsRight && fitsLeft) dir = 'left';
    else if (dir === 'left' && !fitsLeft && fitsRight) dir = 'right';
    const left = dir === 'right' ? (fitsRight || !fitsLeft ? Math.min(toRight, Math.max(4, window.innerWidth - subW - 4)) : toLeft) : Math.max(4, toLeft);
    this.dirs[level] = dir;

    // 垂直位置: ボタンの上端に合わせる。下端をはみ出るときは上に寄せる（高すぎるときは CSS の max-height でスクロール）
    let top = rect.top - 2;
    if (top + subH > window.innerHeight - 4) {
      top = Math.max(4, window.innerHeight - subH - 4);
    }

    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
    this.activeSubmenus.push(sub);
  }

  private populateMenu(container: HTMLDivElement, items: MenuItem[], level: number): void {
    container.replaceChildren();
    // この段をスクロールしたら、その先のサブメニューは開いた項目からずれるので閉じる
    container.onscroll = () => this.closeSubmenus(level);
    this.appendItems(container, items, level);
  }

  private appendItems(container: HTMLDivElement, items: MenuItem[], level: number): void {
    // チェックの印を持つ項目があれば、そのメニューの項目すべてに印の列をとって、ラベルの頭をそろえる
    const checks = items.some((it) => typeof it === 'object' && 'action' in it && it.checked !== undefined);
    container.classList.toggle('has-checks', checks);
    for (const item of items) {
      if (item === 'separator') {
        const hr = document.createElement('div');
        hr.className = 'context-separator';
        hr.setAttribute('role', 'separator');
        container.appendChild(hr);
        continue;
      }
      if ('search' in item) {
        if (level > 0) continue;
        const input = document.createElement('input');
        input.type = 'search';
        input.className = 'cm-search';
        input.placeholder = item.search;
        input.setAttribute('aria-label', item.search);
        input.addEventListener('input', () => this.filter(input));
        this.searchInput = input;
        container.appendChild(input);
        continue;
      }
      if ('header' in item) {
        const h = document.createElement('div');
        h.className = 'context-header';
        h.textContent = item.header;
        container.appendChild(h);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.disabled = !!item.disabled;
      const check = document.createElement('span');
      check.className = 'cm-check';
      const label = document.createElement('span');
      label.className = 'cm-label';
      label.textContent = item.label;
      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'cm-hint';
        hint.textContent = item.hint;
        label.appendChild(hint);
      }
      const key = document.createElement('span');
      key.className = 'cm-key';
      b.append(check, label, key);
      if ('children' in item) {
        b.classList.add('has-submenu');
        b.setAttribute('role', 'menuitem');
        b.setAttribute('aria-haspopup', 'menu');
        b.setAttribute('aria-expanded', 'false');
        key.classList.add('submenu-arrow');
        key.textContent = '▶';
        const open = () => {
          this.cancelHover();
          this.openSubmenu(b, item.children, level);
        };
        b.addEventListener('pointerenter', () => this.hover(level, open));
        // タッチやペンでは載せられないので、押しても開く
        b.addEventListener('click', open);
      } else {
        if (item.checked !== undefined) {
          b.setAttribute('role', 'menuitemcheckbox');
          b.setAttribute('aria-checked', String(item.checked));
          check.textContent = item.checked ? '✓' : '';
        } else b.setAttribute('role', 'menuitem');
        if (item.shortcut) key.textContent = shortcutLabel(item.shortcut);
        if (item.danger) b.classList.add('danger');
        b.addEventListener('pointerenter', () => this.hover(level, () => this.closeSubmenus(level)));
        b.addEventListener('click', () => {
          this.close();
          item.action();
        });
      }
      container.appendChild(b);
    }
  }

  /** level の段で、カーソルを載せた項目に合わせて fn（開く・閉じる）を行う。その段にサブメニューが開いていれば少し待つ */
  private hover(level: number, fn: () => void): void {
    this.cancelHover();
    if (this.activeSubmenus.length <= level) {
      fn();
      return;
    }
    this.hoverTimer = window.setTimeout(() => {
      this.hoverTimer = undefined;
      if (this.visible) fn();
    }, HOVER_DELAY);
  }

  private cancelHover(): void {
    if (this.hoverTimer !== undefined) window.clearTimeout(this.hoverTimer);
    this.hoverTimer = undefined;
  }

  /** メニューのキー操作: ↑↓ で選ぶ、→ と Enter でサブメニューを開く、← で閉じる、Esc で全部閉じる */
  private onKey(e: KeyboardEvent): void {
    if (!this.visible) return;
    const stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // 検索の欄で打っているとき: ↓ で候補へ、Enter で先頭の候補を押す、Esc は言葉を消す（空なら閉じる）。ほかのキーは欄に任せる
    const input = this.searchInput;
    if (input && document.activeElement === input) {
      if (e.isComposing) return;
      const first = (): HTMLButtonElement | undefined => [...this.root.querySelectorAll<HTMLButtonElement>(':scope > button')].find((x) => !x.disabled);
      if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) first()?.focus();
      else if (e.key === 'Tab') {
        // Shift+Tab: いちばん下の項目へ（メニューの外へは出さない）
        const all = [...this.root.querySelectorAll<HTMLButtonElement>(':scope > button')].filter((x) => !x.disabled);
        all[all.length - 1]?.focus();
      }
      else if (e.key === 'Enter') {
        if (input.value.trim()) first()?.click();
      } else if (e.key === 'Escape') {
        if (input.value) {
          input.value = '';
          this.filter(input);
        } else this.close();
      } else return;
      stop();
      return;
    }
    if (e.key === 'Escape') {
      // サブメニューが開いていれば 1 段だけ閉じる（キーボードで入ったときのため）。なければ全部
      const active = document.activeElement;
      const level = this.activeSubmenus.findIndex((m) => m.contains(active));
      if (level >= 0) {
        const btn = this.activeButtons[level];
        this.closeSubmenus(level);
        btn?.focus();
      } else this.close();
      stop();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter', ' ', 'Home', 'End', 'Tab'].includes(e.key)) return;
    const menus = [this.root, ...this.activeSubmenus];
    const active = document.activeElement as HTMLElement | null;
    // 今いるメニュー: フォーカスのあるもの。なければいちばん深いもの
    let level = menus.findIndex((m) => active && m.contains(active));
    if (level < 0) level = menus.length - 1;
    const menu = menus[level];
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>(':scope > button')].filter((x) => !x.disabled);
    if (!buttons.length) {
      if (e.key === 'Tab') stop();
      return;
    }
    const at = active ? buttons.indexOf(active as HTMLButtonElement) : -1;
    const down = e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey);
    const up = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
    // いちばん上の段の先頭から ↑ で、検索の欄へ戻る
    if (up && level === 0 && at === 0 && this.searchInput) {
      this.searchInput.focus();
      stop();
      return;
    }
    if (down || up) {
      const step = down ? 1 : -1;
      const next = at < 0 ? (step > 0 ? 0 : buttons.length - 1) : (at + step + buttons.length) % buttons.length;
      buttons[next].focus();
      // 選んだ項目のサブメニューは閉じる（→ で開く）
      this.closeSubmenus(level);
    } else if (e.key === 'Home' || e.key === 'End') {
      buttons[e.key === 'Home' ? 0 : buttons.length - 1].focus();
    } else if (e.key === 'ArrowRight' || ((e.key === 'Enter' || e.key === ' ') && active?.classList.contains('has-submenu'))) {
      if (at < 0 || !buttons[at].classList.contains('has-submenu')) {
        if (e.key === 'ArrowRight') stop();
        return;
      }
      buttons[at].click();
      this.activeSubmenus[level]?.querySelector<HTMLButtonElement>(':scope > button:not(:disabled)')?.focus();
    } else if (e.key === 'ArrowLeft') {
      if (level === 0) {
        stop();
        return;
      }
      const btn = this.activeButtons[level - 1];
      this.closeSubmenus(level - 1);
      btn?.focus();
    } else {
      // Enter / スペース: フォーカスのある項目を押す（項目が選ばれる前でも裏の画面へは流さない）
      if (at >= 0) buttons[at].click();
    }
    stop();
  }

  /** 開いているか */
  get visible(): boolean {
    return this.root.style.display === 'block';
  }

  close(): void {
    this.cancelHover();
    this.closeSubmenus();
    this.root.style.display = 'none';
  }
}

let shared: ContextMenu | null = null;

/** 画面に 1 つだけのメニュー（window のリスナーを張るので、移植元と同じく 1 つを使い回す） */
export function sharedContextMenu(): ContextMenu {
  if (!shared) shared = new ContextMenu(document.body);
  return shared;
}

let holdUntil = 0;
let holdInstalled = false;

/**
 * キーで自前のメニューを出したあと、少しの間ブラウザの contextmenu を止める（Windows では ContextMenu キーを離したときに
 * contextmenu が来て、ブラウザのメニューが重なるか、キャンバスの右クリックの処理がもう一度メニューを開く）。移植元の key-menu.ts と同じ
 */
export function holdBrowserMenu(ms = 600): void {
  if (!holdInstalled && typeof window !== 'undefined') {
    holdInstalled = true;
    window.addEventListener(
      'contextmenu',
      (e) => {
        if (performance.now() < holdUntil) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true,
    );
  }
  holdUntil = performance.now() + ms;
}
