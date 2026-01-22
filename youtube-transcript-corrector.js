// youtube-transcript-corrector.js
// Script para coletar transcrições do YouTube e corrigir com IA

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { google } = require('googleapis');
const youtube = google.youtube('v3');
const { YoutubeTranscript } = require('youtube-transcript');

// Configurações
const CONFIG = {
  outputDir: './transcriptions',
  correctedDir: './corrected-transcriptions',
  maxConcurrentRequests: 3
};

// Certifique-se de que os diretórios existam
[CONFIG.outputDir, CONFIG.correctedDir].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Função principal
async function main() {
  try {
    const playlistId = process.argv[2];
    
    if (!playlistId) {
      console.error('Por favor, forneça o ID da playlist como argumento.');
      console.error('Uso: node youtube-transcript-corrector.js PLAYLIST_ID');
      process.exit(1);
    }

    // Obter a chave de API do YouTube das variáveis de ambiente
    const youtubeApiKey = process.env.YOUTUBE_API_KEY;
    if (!youtubeApiKey) {
      console.error('YOUTUBE_API_KEY não encontrada nas variáveis de ambiente.');
      process.exit(1);
    }

    // Obter a chave de API de IA das variáveis de ambiente
    const aiApiKey = process.env.AI_API_KEY;
    if (!aiApiKey) {
      console.error('AI_API_KEY não encontrada nas variáveis de ambiente.');
      process.exit(1);
    }

    console.log(`Coletando vídeos da playlist: ${playlistId}...`);
    const videoIds = await getPlaylistVideoIds(playlistId, youtubeApiKey);
    console.log(`Encontrados ${videoIds.length} vídeos na playlist.`);

    console.log('Coletando transcrições...');
    const results = await processVideoBatches(videoIds);
    
    console.log(`Processo concluído. ${results.success} transcrições coletadas e corrigidas.`);
    if (results.failed.length > 0) {
      console.log(`Falha em ${results.failed.length} vídeos: ${results.failed.join(', ')}`);
    }
  } catch (error) {
    console.error('Erro ao executar o script:', error.message);
    process.exit(1);
  }
}

// Função para obter os IDs dos vídeos de uma playlist
async function getPlaylistVideoIds(playlistId, apiKey, pageToken = null, allIds = []) {
  try {
    const response = await youtube.playlistItems.list({
      key: apiKey,
      part: 'contentDetails',
      playlistId,
      maxResults: 50,
      pageToken
    });

    const videoIds = response.data.items.map(item => item.contentDetails.videoId);
    allIds = [...allIds, ...videoIds];

    // Se houver mais páginas, continue a busca
    if (response.data.nextPageToken) {
      return getPlaylistVideoIds(playlistId, apiKey, response.data.nextPageToken, allIds);
    }

    return allIds;
  } catch (error) {
    console.error('Erro ao buscar vídeos da playlist:', error.message);
    throw error;
  }
}

// Função para processar vídeos em lotes para evitar muitas requisições simultâneas
async function processVideoBatches(videoIds) {
  const results = {
    success: 0,
    failed: []
  };

  // Processamento em lotes
  for (let i = 0; i < videoIds.length; i += CONFIG.maxConcurrentRequests) {
    const batch = videoIds.slice(i, i + CONFIG.maxConcurrentRequests);
    const batchPromises = batch.map(videoId => processVideo(videoId).catch(err => {
      console.error(`Erro ao processar o vídeo ${videoId}:`, err.message);
      results.failed.push(videoId);
      return null;
    }));

    const batchResults = await Promise.all(batchPromises);
    results.success += batchResults.filter(Boolean).length;
    
    // Aguarde um pouco entre os lotes para evitar limitação de taxa
    if (i + CONFIG.maxConcurrentRequests < videoIds.length) {
      console.log(`Aguardando antes do próximo lote...`);
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  return results;
}

// Função para processar um único vídeo
async function processVideo(videoId) {
  try {
    console.log(`Processando vídeo: ${videoId}`);
    
    // Obter informações do vídeo para o título
    const videoInfo = await getVideoInfo(videoId);
    
    // Obter transcrição do vídeo
    const transcription = await getTranscription(videoId);
    
    // Salvar transcrição original
    const originalFilePath = path.join(CONFIG.outputDir, `${videoId}.json`);
    fs.writeFileSync(originalFilePath, JSON.stringify(transcription, null, 2));
    
    // Processar texto da transcrição para um formato mais limpo
    const processedText = transcription.map(item => item.text).join(' ');
    
    // Enviar para a API de IA para correção
    const correctedText = await correctTranscription(processedText);
    
    // Salvar texto corrigido
    const correctedFilePath = path.join(CONFIG.correctedDir, `${videoId}.txt`);
    const header = `Título: ${videoInfo.title}\nCanal: ${videoInfo.channelTitle}\nID: ${videoId}\n\nTRANSCRIÇÃO CORRIGIDA:\n\n`;
    fs.writeFileSync(correctedFilePath, header + correctedText);
    
    console.log(`✓ Transcrição processada para o vídeo: ${videoId}`);
    return videoId;
  } catch (error) {
    console.error(`Erro ao processar transcrição para o vídeo ${videoId}:`, error.message);
    throw error;
  }
}

// Função para obter informações do vídeo
async function getVideoInfo(videoId) {
  try {
    const youtubeApiKey = process.env.YOUTUBE_API_KEY;
    const response = await youtube.videos.list({
      key: youtubeApiKey,
      part: 'snippet',
      id: videoId
    });

    if (response.data.items.length === 0) {
      throw new Error(`Vídeo não encontrado: ${videoId}`);
    }

    const snippet = response.data.items[0].snippet;
    return {
      title: snippet.title,
      channelTitle: snippet.channelTitle
    };
  } catch (error) {
    console.error(`Erro ao buscar informações do vídeo ${videoId}:`, error.message);
    throw error;
  }
}

// Função para obter a transcrição de um vídeo
async function getTranscription(videoId) {
  try {
    const transcript = await YoutubeTranscript.fetchTranscript(videoId);
    return transcript;
  } catch (error) {
    console.error(`Erro ao obter transcrição para o vídeo ${videoId}:`, error.message);
    throw error;
  }
}

// Função para enviar texto para correção usando API de IA
async function correctTranscription(text) {
  try {
    // Exemplo usando a API da OpenAI, mas você pode adaptar para qualquer API de IA
    const aiApiKey = process.env.AI_API_KEY;
    const aiApiUrl = process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions';
    
    const response = await axios.post(
      aiApiUrl,
      {
        model: "gpt-4", // ou outro modelo adequado
        messages: [
          {
            role: "system",
            content: "Você é um assistente especializado em corrigir transcrições de vídeos. " +
                     "Sua tarefa é corrigir erros gramaticais, pontuação, e melhorar a legibilidade " +
                     "sem alterar o significado original. Mantenha todas as informações técnicas precisas."
          },
          {
            role: "user",
            content: "Por favor, corrija esta transcrição de um vídeo:\n\n" + text
          }
        ],
        temperature: 0.3
      },
      {
        headers: {
          'Authorization': `Bearer ${aiApiKey}`,
          'Content-Type': 'application/json'
        }
      }
    );

    return response.data.choices[0].message.content.trim();
  } catch (error) {
    console.error('Erro ao corrigir a transcrição com IA:', error.message);
    // Em caso de erro, retorne o texto original
    console.log('Retornando texto sem correções devido ao erro na API de IA');
    return text;
  }
}

// Executar o script
main();