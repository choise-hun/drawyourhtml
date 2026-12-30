const {test, expect} = require('@playwright/test');
const {hook, screen, openPlayer, drag, button, request, V3, marks} = require('../support/annotations');
const {checkLayout} = require('../support/layout-check');
const nodes = async page => (await hook(page, 'getScene'))?.nodes;
async function open(page, x=580, y=165) {
  await page.mouse.click(...await screen(page,x,y), {button:'right'});
  await page.getByRole('menuitem',{name:'로컬 AI 편집'}).click({timeout:2000});
  return page.getByRole('dialog',{name:'로컬 AI 편집'});
}
test('박스 배경 분리와 자식 이동', async ({page})=>{
  await page.goto('/');
  const html='<style>body{margin:0;height:500px}.box{width:200px;height:70px;background:#fd0000;border:2px solid blue;border-radius:8px}</style>'+
    '<div class="box"></div><div class="box"><span>span</span></div><div class="box"><h3>heading</h3></div>';
  await page.locator('input[type=file]').setInputFiles({name:'box.html',mimeType:'text/html',buffer:Buffer.from(html)});
  await expect.poll(async()=> (await nodes(page))?.length,{timeout:3500}).toBe(5);
  const before=await nodes(page);
  for(const y of [35,110,185]) expect(await hook(page,'boardPixel',120,y)).toEqual([255,255,255,255]);
  expect(before[1].groupId).toBeTruthy();
  expect(before[1].groupId).toBe(before[2].groupId);
  expect(before.map(n=>n.kind)).toEqual(['box','box','text','box','text']);
  await drag(page,150,110,100,0);
  const after=await nodes(page);
  for(const i of [1,2]) expect(after[i].bbox.x-before[i].bbox.x).toBeCloseTo(100,-1);
  expect(after[3]).toEqual(before[3]);
  await page.mouse.dblclick(...await screen(page,250,110));
  await drag(page,250,110,50,0);
  const solo=await nodes(page);
  expect(solo[1].bbox.x-after[1].bbox.x).toBeCloseTo(50,-1);
  expect(solo[2]).toEqual(after[2]);
  await expect.poll(()=>hook(page,'saveStatus')).toBe('saved');
  await page.reload();
  await expect.poll(()=>nodes(page)).toEqual(solo);
});
for(const width of [390,768,1150,1280]) test('로컬 편집 배치 '+width, async ({page})=>{
  await page.setViewportSize({width,height:900});
  await page.goto('/');
  if(width<1150) await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
  else {
    await openPlayer(page);
    const d=await open(page);
    await expect(d.getByLabel('편집 요청')).toBeVisible();
  }
  expect((await checkLayout(page,{width})).fails).toEqual([]);
  if(process.env.LAYOUT_SHOTS) await page.screenshot({path:process.env.LAYOUT_SHOTS+'/local-'+width+'.png'});
});
const api='http://127.0.0.1:8080/v1/chat/completions';
const result=content=>({json:{choices:[{message:{content}}]}});
async function start(page) {
  await page.goto('/');
  await openPlayer(page);
  const d=await open(page);
  await d.getByLabel('편집 요청').fill('오른쪽으로 20px 이동');
  return d;
}
test('선택만 변경하고 한 번에 되돌린다',async({page})=>{
  const d=await start(page);
  const before=await nodes(page);
  let count=0;
  await page.route(api,async route=>{
    count++;
    const req=route.request();
    expect(req.headers().authorization).toBeUndefined();
    expect(req.postData()).not.toContain('0:14');
    expect(req.postDataJSON().messages[1].content).toContain('오른쪽');
    await route.fulfill(result('{"dx":20,"color":"#112233","width":100}'));
  });
  await button(d,'바로 적용').click();
  await expect(d).toBeHidden();
  expect(count).toBe(1);
  const after=await nodes(page);
  expect(after[0].bbox.x).toBe(before[0].bbox.x+20);
  expect(after[0].bbox.w).toBeCloseTo(100);
  expect(after[0].text.color).toBe('#112233');
  expect(after.slice(1)).toEqual(before.slice(1));
  await page.keyboard.press('Control+z');
  expect(await nodes(page)).toEqual(before);
});
test('미허용 속성·범위·응답 오류는 부분 반영하지 않는다',async({page})=>{
  const d=await start(page);
  const before=await nodes(page);
  for (const raw of ['{"dx":20,"id":"n2"}','{"dx":20,"width":0.5}','{"dx":1e309}','{"dx":20,"fill":"url(x)"}','{}','invalid','{"dx":20,"fill":"#123456"}','x'.repeat(66000)]) {
    await page.route(api,r=>r.fulfill(result(raw)),{times:1});
    await button(d,'바로 적용').click();
    await expect(d.getByRole('alert')).toContainText('적용할 수 없는',{timeout:1500});
    expect(await nodes(page)).toEqual(before);
  }
});
test('보드 밖 이동과 잘린 응답을 거부한다', async({page})=>{
  const d=await start(page);
  const before=await nodes(page);
  await page.route(api,r=>r.fulfill(result('{"dx":8000}')),{times:1});
  await button(d,'바로 적용').click();
  await expect(d.getByRole('alert')).toContainText('화면 밖');
  await page.route(api,r=>r.fulfill({json:{choices:[{finish_reason:'length',message:{content:'{"dx":10}'}}]}}));
  await button(d,'바로 적용').click();
  await expect(d.getByRole('alert')).toContainText('적용할 수 없는');
  expect(await nodes(page)).toEqual(before);
});
test('취소한 로컬 응답은 적용하지 않는다',async({page})=>{
  const d=await start(page);
  const before=await nodes(page);
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const sent=page.waitForRequest(api);
  await page.route(api,async route=>{await wait;await route.fulfill(result('{"dx":33}'));});
  await button(d,'바로 적용').click();
  await sent;
  await expect(button(d,'편집 중…')).toBeDisabled();
  const failed=page.waitForEvent('requestfailed',r=>r.url()===api,{timeout:2500});
  await button(d,'취소').click();
  release();
  await failed;
  await expect(d).toBeHidden();
  expect(await nodes(page)).toEqual(before);
});
test('AI 표시 두 영역의 간격과 그룹을 바꾸고 표시를 보존한다',async({page})=>{
  await page.goto('/');
  await openPlayer(page);
  await button(page,'AI 표시').click();
  const note='가로 간격을 50px로 맞춰줘';
  await request(page,{...V3[0],note});
  const before=await nodes(page), original=await marks(page);
  for (const response of ['{"gapX":50}','{"group":"join"}','{"group":"split"}']) {
    const d=await open(page,600,139);
    await expect(d.getByLabel('편집 요청')).toHaveValue(note);
    await page.route(api,r=>r.fulfill(result(response)),{times:1});
    await button(d,'바로 적용').click();
    await expect(d).toBeHidden({timeout:1800});
    const after=await nodes(page);
    expect(after[1].bbox.x-after[0].bbox.x-after[0].bbox.w).toBeCloseTo(50);
    if (response.includes('join')) {
      expect(after[0].groupId).toBeTruthy();
      expect(after[0].groupId).toBe(after[1].groupId);
    } else expect(after[0].groupId).toBeNull();
    expect(after.slice(2)).toEqual(before.slice(2));
    expect(await marks(page)).toEqual(original);
  }
});

async function importPanels(page,body) {
  await page.goto('/');
  const html='<style>body{margin:0;height:500px}div{width:140px;height:60px;background:red}</style>'+body;
  await page.locator('input[type=file]').setInputFiles({name:'panels.html',mimeType:'text/html',buffer:Buffer.from(html)});
  await expect.poll(async()=> (await hook(page,'getScene'))?.source.fileName).toBe('panels.html');
}
test('비대칭·타원·백분율 모서리는 원본 배경에 보존한다', async({page})=>{
  await importPanels(page,'<div style="border-radius:16px 16px 0 0"></div>'+
    '<div style="border-radius:20px / 8px"></div><div style="border-radius:50%"></div><div style="border-radius:6px"></div>');
  expect((await nodes(page)).map(n=>n.style.radius)).toEqual([6]);
  expect(await hook(page,'boardPixel',1,1)).toEqual([255,255,255,255]);
  for (const y of [58,90,150]) expect(await hook(page,'boardPixel',1,y)).toEqual([255,0,0,255]);
});
test('겹친 패널의 z-index가 DOM 순서보다 우선한다',async({page})=>{
  await importPanels(page,'<div style="position:absolute;z-index:2"></div>'+
    '<div style="position:absolute;z-index:1;left:30px;background:blue"></div>');
  expect((await nodes(page)).map(n=>n.style.fill)).toEqual(['#0000FF','#FF0000']);
  await drag(page,80,30,100,0);
  const after=await nodes(page);
  expect(after[0].bbox.x).toBe(30);
  expect(after[1].bbox.x).toBeCloseTo(100,-1);
});
