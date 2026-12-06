import { test, expect } from 'acdev/test'
import { fileURLToPath } from 'node:url'

const jsonInput = (app: any) => app.getByRole('textbox', { name: 'JSON 输入' })
const filterInput = (app: any) => app.getByRole('textbox', { name: 'jq 表达式' })
const result = (app: any) => app.getByRole('region', { name: '运行结果', exact: true })
const alert = (app: any) => app.getByRole('alert')

test('1. 粘贴 JSON、输入表达式并实时看到结果', async ({ app }) => {
  await jsonInput(app).fill('{"people":[{"name":"Ada","age":36},{"name":"Grace","age":45}]}')
  await filterInput(app).fill('.people[] | select(.age > 40) | .name')
  await expect(result(app)).toContainText('Grace', { timeout: 10000 })
  await expect(result(app)).not.toContainText('Ada')
})

test('2. 表达式写错时显示错误信息', async ({ app }) => {
  await jsonInput(app).fill('{"a":1}')
  await filterInput(app).fill('.[')
  await expect(alert(app)).toContainText('error', { timeout: 10000 })
})

test('3. 保存常用表达式，重新打开后还在', async ({ app }) => {
  await jsonInput(app).fill('{"a":1}')
  await filterInput(app).fill('.a')
  await app!.getByRole('textbox', { name: '表达式名称' }).fill('取 a')
  await app!.getByRole('button', { name: '保存当前表达式' }).click()
  await expect(app!.getByRole('list', { name: '已保存的表达式列表' })).toContainText('取 a')
  await app!.reload()
  await expect(app!.getByRole('list', { name: '已保存的表达式列表' })).toContainText('取 a')
})

test('4. 打开 JSON 文件（拖入）并运行', async ({ app, acde }) => {
  await acde.drop([fileURLToPath(new URL('./sample.json', import.meta.url))], { web: 'jq' })
  await expect(jsonInput(app)).toHaveValue(/from file/, { timeout: 10000 })
  await filterInput(app).fill('.hello')
  await expect(result(app)).toContainText('from file', { timeout: 10000 })
})

test('5. 批量比较新功能', async ({ app }) => {
  await jsonInput(app).fill('{"name":"jq","stars":36508}')
  await app!.getByRole('textbox', { name: '待比较的表达式' }).fill('.name\n.stars')
  await app!.getByRole('button', { name: '并排运行' }).click()
  await expect(app!.getByText('.stars')).toBeVisible()
  await expect(app!.getByText('36508')).toBeVisible()
})

test('6. 新功能：下载运行结果', async ({ app }) => {
    await app.locator('#json-input').fill('{"name":"jq","stars":36508}')
    await app.locator('#filter').fill('.name')
    await expect(app.getByRole('region', { name: '运行结果', exact: true })).toContainText('jq', { timeout: 10000 })
    await app.locator('#download-result').click()
    await expect(app.locator('#result-download-link')).toHaveAttribute('download', 'jq-result.json')
    await expect(app.locator('#result-download-link')).toHaveAttribute('href', /^data:application\/json/)
})

test('7. 新功能：导入收藏表达式', async ({ app }) => {
    const text = await Bun.file(fileURLToPath(new URL('./favorites.json', import.meta.url))).text()
    await app.evaluate(`fetch('/api/favorites/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:${JSON.stringify(text)}})}).then(r=>r.json())`)
    await app.reload()
    await expect(app.getByRole('list', { name: '已保存的表达式列表' })).toContainText('导入的表达式', { timeout: 10000 })
})

test('8. 新功能：历史表达式一键回填', async ({ app }) => {
    await app.locator('#json-input').fill('{"name":"jq","stars":36508}')
    await app.locator('#filter').fill('.stars')
    await expect(app.getByRole('region', { name: '运行结果', exact: true })).toContainText('36508', { timeout: 10000 })
    await app.getByRole('button', { name: '刷新历史' }).click()
    const button = app.getByRole('button', { name: /回填历史表达式/ }).first()
    const label = await button.name()
    await button.click()
    await expect(app.locator('#filter')).toHaveValue(label.replace('回填历史表达式 ', ''))
})

test('9. 负号表达式与默认批量比较（keys）及两步删除收藏', async ({ app }) => {
    await jsonInput(app).fill('{"name":"jq","stars":36508,"age":10}')
    await filterInput(app).fill('-.age')
    await expect(result(app)).toContainText('-10', { timeout: 10000 })

    await app.getByRole('button', { name: '并排运行' }).click()
    await expect(app.locator('#compare-result')).toContainText('"stars"', { timeout: 10000 })

    await app.getByRole('textbox', { name: '表达式名称' }).fill('待删表达式')
    await app.getByRole('button', { name: '保存当前表达式' }).click()
    await expect(app.getByRole('list', { name: '已保存的表达式列表' })).toContainText('待删表达式')
    const delBtn = app.getByRole('button', { name: '删除表达式 待删表达式' })
    await delBtn.click()
    const confirmBtn = app.getByRole('button', { name: '再点一次确认删除 待删表达式' })
    await expect(confirmBtn).toBeVisible()
    await confirmBtn.click()
    await expect(app.getByRole('list', { name: '已保存的表达式列表' })).not.toContainText('待删表达式')
    await app.reload()
    await expect(app.getByRole('list', { name: '已保存的表达式列表' })).not.toContainText('待删表达式')
})
