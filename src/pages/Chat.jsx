import React, { useContext } from "react";
import { dataContext, PrevUser } from "../context/UserContext";

function isImageSource(value) {
    if (typeof value !== "string") return false;
    return value.startsWith("blob:") || value.startsWith("data:image/") || value.startsWith("http://") || value.startsWith("https://");
}

function Chat() {
    let { showResult, prevFeature } = useContext(dataContext);
    return (
        <div className="chat-page">
            <div className="user">
                {prevFeature==="upimg"?<><img src={PrevUser.imgUrl} alt="" />
                <span>{PrevUser.prompt}</span></>:<><span>{PrevUser.prompt}</span></>}
                
            </div>

            <div className="ai">
                {prevFeature==="genimg"?
                <>
                
                {!showResult
                    ? <span>Generating Image...</span>
                    : isImageSource(showResult)
                        ? <img src={showResult} alt="Generated" />
                        : <span>{showResult}</span>}
                </>
                :
                !showResult?
                 <span></span>
                 :
                 <span>{showResult}</span>}
            </div>
            
        </div>
    );
}

export default Chat;