import { reactive } from 'vue';

/**
 * 激励广告适配层
 *
 * 当前 H5 使用「模拟激励广告」：全屏倒计时 5 秒，完整看完才算完成。
 * 以后移植微信小游戏时，只需要把 rewardedAd 换成基于 wx.createRewardedVideoAd 的实现，
 * 业务层只关心 show() 返回的 { completed: boolean }。
 */
export interface RewardedAdResult {
  /** 用户是否完整看完了广告（提前关闭 / 加载失败均为 false） */
  completed: boolean;
}

export interface RewardedAdAdapter {
  readonly id: string;
  readonly label: string;
  /** 展示一次激励广告；用户主动触发 */
  show(): Promise<RewardedAdResult>;
}

/** 模拟广告弹层的响应式状态，由 RewardAdHost.vue 渲染 */
export const mockAdState = reactive({
  open: false,
  totalSeconds: 5,
  secondsLeft: 5,
});

let resolver: ((result: RewardedAdResult) => void) | null = null;
let timer: number | null = null;

function clearTimer(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

function closeMockAd(completed: boolean): void {
  clearTimer();
  mockAdState.open = false;
  const done = resolver;
  resolver = null;
  done?.({ completed });
}

export const mockRewardedAd: RewardedAdAdapter = {
  id: 'mock',
  label: '模拟激励广告',
  show() {
    if (resolver) return Promise.resolve({ completed: false });
    mockAdState.secondsLeft = mockAdState.totalSeconds;
    mockAdState.open = true;
    return new Promise<RewardedAdResult>((resolve) => {
      resolver = resolve;
      timer = window.setInterval(() => {
        if (!mockAdState.open) {
          clearTimer();
          return;
        }
        mockAdState.secondsLeft = Math.max(0, mockAdState.secondsLeft - 1);
        if (mockAdState.secondsLeft <= 0) closeMockAd(true);
      }, 1000);
    });
  },
};

/** 用户提前关闭模拟广告：不发奖励 */
export function skipRewardedAd(): void {
  closeMockAd(false);
}

/**
 * 全局广告实例。接微信小游戏时：
 *   const rewardedAd = createWxRewardedAdAdapter(adUnitId)
 * 业务代码（RoomView 的 onRequestHint）无需改动。
 */
export const rewardedAd: RewardedAdAdapter = mockRewardedAd;
