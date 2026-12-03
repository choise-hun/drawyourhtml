import React,{useState} from 'react';
export function App(){
 const [layers,setLayers]=useState(true);
 return <main><div className="mobile">데스크톱(폭 1150px 이상)에서 열어 주세요</div><div className="desktop"><header><button onClick={()=>setLayers(!layers)}>레이어</button><span>Draw your HTML</span><span className="spacer"/><button disabled>내보내기</button></header><div className="workspace">{layers&&<aside className="layers" data-align-group="panels:top">LAYERS</aside>}<section className="stage"><div className="empty"><h1>HTML 파일을 끌어 놓거나 선택</h1><button>파일 선택</button></div><nav role="toolbar">선택 · 마스킹 · 폭 맞춤</nav></section><aside className="properties" data-align-group="panels:top">속성</aside></div></div></main>
}
