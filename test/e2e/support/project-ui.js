const { expect } = require('@playwright/test');

const tabList = (page) => page.getByRole('tablist', { name: '열린 프로젝트' });
const projectTab = (page, name) => tabList(page).getByRole('tab', { name });
const projectTabs = (page) => tabList(page).getByRole('tab');

async function openProjectMenu(page) {
  await page.getByRole('button', { name: '프로젝트 메뉴' }).click();
  const menu = page.getByRole('menu', { name: '프로젝트 메뉴' });
  await expect(menu).toBeVisible();
  return menu;
}

async function setRenderWidth(page, width) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: /렌더 폭/ }).click();
  await page.getByRole('menuitemradio', { name: `${width}px` }).click();
}

async function createProject(page, name) {
  await page.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).click();
  const dialog = page.getByRole('dialog', { name: '새 프로젝트' });
  await expect(dialog).toBeVisible();
  if (name !== undefined) await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '만들기' }).click();
}

async function renameProject(page, name) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '이름 변경' }).click();
  const dialog = page.getByRole('dialog', { name: '이름 변경' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '변경' }).click();
}

async function deleteProject(page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '프로젝트 삭제' }).click();
}

async function uploadProject(page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '클라우드에 올리기' }).click();
}

async function openHome(page) {
  await page.getByRole('button', { name: '홈' }).click();
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
}

const homeCard = (page, name) =>
  page.locator('.home-card').filter({ has: page.getByText(name, { exact: true }) });

module.exports = {
  tabList,
  projectTab,
  projectTabs,
  openProjectMenu,
  setRenderWidth,
  createProject,
  renameProject,
  deleteProject,
  uploadProject,
  openHome,
  homeCard,
};
