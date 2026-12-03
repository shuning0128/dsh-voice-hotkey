/**
 * Bundle 入口：本包只声明 `dsh.bundle.patch`，给插件列表与详情页头部提供
 * 标题、描述与组合图标。它没有 Loader 行，因此不需要 Config，也没有
 * `dsh.client` —— 两个组件的界面各自挂在它们自己包的包根行上。
 *
 * 保留这个入口只是为了任何按包名导入本包的宿主代码都能安全拿到一个插件对象。
 */
export const name = '@shuning0128/dsh-voice-hotkey'

export function apply() {}

export default { name, apply }
