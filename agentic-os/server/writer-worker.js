import {getLlama,LlamaChatSession} from 'node-llama-cpp';

process.once('disconnect',()=>process.exit(0));
const maxTokens=150;
let sequence;

process.on('message',async ({id,system,user})=>{
  try {
    if (!sequence) {
      const llama=await getLlama({gpu:false,build:'never'});
      const model=await llama.loadModel({modelPath:process.argv[2],useMmap:true});
      const context=await model.createContext({contextSize:2048,threads:2,batchSize:64});
      sequence=context.getSequence();
    }
    // A fresh conversation every time. Keep only the exact token prefix, never a
    // shifted match later in the document or any part of the previous answer.
    const session=new LlamaChatSession({contextSequence:sequence,systemPrompt:system});
    const chatHistory=[...session.getChatHistory(),{type:'user',text:user},{type:'model',response:[]}];
    const {contextText}=session.chatWrapper.generateContextState({chatHistory});
    const tokens=contextText.tokenize(sequence.model.tokenizer);
    // Let the session handle oversized prompts from an empty sequence. Its
    // compressed context is not comparable to the original wrapped tokens.
    const fits=tokens.length+maxTokens<sequence.contextSize;
    const prefix=fits?tokens.slice(0,-1):[];
    const meter=sequence.tokenMeter;
    const before=meter.getState();
    await sequence.adaptStateToTokens(prefix,false);
    const retained=sequence.nextTokenIndex;
    const text=await session.prompt(user,{temperature:0.35,seed:42,maxTokens,repeatPenalty:{penalty:1.1}});
    session.dispose({disposeSequence:false});
    const matched=sequence.compareContextTokens(tokens).firstDifferentIndex===tokens.length;
    await sequence.adaptStateToTokens(matched?prefix:[],false);
    const inputTokens=meter.usedInputTokens-before.usedInputTokens;
    const outputTokens=meter.usedOutputTokens-before.usedOutputTokens;
    // The last prompt token produces logits and is not charged as input.
    const reusedTokens=matched?Math.max(0,Math.min(retained,prefix.length-inputTokens)):0;
    process.send({id,text,usage:{inputTokens,outputTokens,reusedTokens,promptTokens:tokens.length}});
  } catch (error) {
    console.error('AutOS writer:',error.name);
    process.send({id,error:true});
  }
});
