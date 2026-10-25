import { Check } from 'lucide-react'
import { UI_THEMES } from '../../../shared/uiTheme'
import { useAppStore } from '../store/appStore'
import clearPreview from '../assets/theme-clear-preview.png'
import darkPreview from '../assets/theme-dark-preview.png'

const previews = { clear: clearPreview, dark: darkPreview }

export function AppearanceSettings(): JSX.Element {
  const theme = useAppStore((state) => state.settings.uiTheme)
  const setSettings = useAppStore((state) => state.setSettings)
  return <section className="settings-section appearance-settings" aria-label="界面主题">
    <div className="section-title"><div><h2>界面主题</h2><p>选择后立即生效，并自动保存。</p></div></div>
    <div className="appearance-options" role="radiogroup" aria-label="选择界面主题">
      {UI_THEMES.map((item) => <label key={item.id} className={`appearance-option ${theme === item.id ? 'selected' : ''}`}>
        <input type="radio" name="ui-theme" value={item.id} checked={theme === item.id} onChange={() => setSettings({ uiTheme: item.id })} />
        <img className="appearance-preview" src={previews[item.id]} alt={`${item.name}主题预览`} />
        <span className="appearance-option-title"><strong>{item.name}</strong>{theme === item.id && <Check size={16} aria-label="当前主题" />}</span>
        <span className="appearance-option-description">{item.description}</span>
      </label>)}
    </div>
  </section>
}
