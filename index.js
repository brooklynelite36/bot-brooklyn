require("dotenv").config();
const {
    Client,
    GatewayIntentBits,
    ChannelType,
    PermissionsBitField,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    TextInputBuilder,
    TextInputStyle,
    ModalBuilder,
    EmbedBuilder,
    OverwriteType,
} = require("discord.js");
const express = require("express");
const fs = require('fs');

// --- IDs IMPORTANTES ---
const farmCategoryId = "1353401027042218185";
const taticoCategoryId = "1387129527846703116";
const lateCategoryId = "1353400948705460367"; // Categoria de Cobrança (Para onde vão os atrasados)
const ignoredCategoryId = "1354567156783911062"; // [NOVO] Categoria BLINDADA (O bot NÃO mexe aqui)

const managerPanelChannelId = "1432465774681002005";
const chestLogChannelId = "1411634439582253056";
const approvalChannelId = "1374143041862107236";
const reportChannelId = "1411936187152863312";
const firstFarmRoleId = "1090643787933565048";
const managerRoleId = "1090643787933565053";
const preRegisterRoleId = "1418826845079474196";
const postRegisterRoleId = "1246806959047577610";
const paymentLogChannelId = "1411634091933044786";

// --- IDs VENDAS ---
const painelVendasChannelId = "1376748318796808313"; 
const logVendasChannelId = "1376748461831225455";    
const logEncomendasChannelId = "1441111041403519056"; 
// ----------------------

const farmRules = {
    1: { item: "pólvora", aliases: ["polvora"], units: 1000, value: "R$ 400K", days: 1 },
    2: { item: "cartucho de fuzil", aliases: ["cartucho de fuzil", "fuzil"], units: 500, value: "R$ 400K", days: 1 },
    3: { item: "cartucho de sub metralhadora", aliases: ["cartucho de sub", "cartucho de sub metralhadora", "sub", "smg"], units: 500, value: "R$ 400K", days: 1 },
    4: { item: "projetil de fuzil", aliases: ["projetil de fuzil"], units: 500, value: "R$ 400K", days: 1 },
    5: { item: "projetil de sub metralhadora", aliases: ["projetil de sub", "projetil de sub metralhadora", "projetil smg"], units: 500, value: "R$ 400K", days: 1 },
    6: { item: "pólvora", aliases: ["polvora"], units: 2000, value: "R$ 800K", days: 1 },
    7: { item: "cartucho de pistola", aliases: ["cartucho de pistola", "cartucho pistola", "pistola"], units: 500, value: "R$ 400K", days: 1 },
    8: { item: "projetil de pistola", aliases: ["projetil de pistola", "projetil pistola"], units: 500, value: "R$ 400K", days: 1 },
    0: null, // Domingo
};

const pendingApprovals = new Map();
let recruitmentsData = {};
const RECRUITMENT_FILE = './recruitments.json';

function loadRecruitments() {
    try {
        if (fs.existsSync(RECRUITMENT_FILE)) {
            const data = fs.readFileSync(RECRUITMENT_FILE, 'utf8');
            recruitmentsData = data ? JSON.parse(data) : {};
            console.log('Dados de recrutamento carregados.');
        } else {
            recruitmentsData = {};
            saveRecruitments();
            console.log('Arquivo recruitments.json criado.');
        }
    } catch (error) {
        console.error('Erro ao carregar recruitments.json:', error);
        recruitmentsData = {};
    }
}

function saveRecruitments() {
    try {
        fs.writeFileSync(RECRUITMENT_FILE, JSON.stringify(recruitmentsData, null, 2));
    } catch (error) {
        console.error('Erro ao salvar recruitments.json:', error);
    }
}

// --- FUNÇÃO CATEGORIA INTELIGENTE ---
async function getAvailableCategory(guild, originalCategoryId) {
    const originalCategory = guild.channels.cache.get(originalCategoryId);
    if (!originalCategory) return null;
    if (originalCategory.children.cache.size < 49) return originalCategory;

    console.log(`[INFO] Categoria '${originalCategory.name}' está cheia. Buscando overflow...`);
    let counter = 2;
    const baseName = originalCategory.name.replace(/ #\d+$/, "").trim();

    while (true) {
        const targetName = `${baseName} #${counter}`;
        let targetCategory = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === targetName);

        if (targetCategory) {
            if (targetCategory.children.cache.size < 49) return targetCategory;
        } else {
            try {
                console.log(`[INFO] Criando nova categoria: ${targetName}`);
                targetCategory = await guild.channels.create({
                    name: targetName,
                    type: ChannelType.GuildCategory,
                    position: originalCategory.position + (counter - 1),
                    permissionOverwrites: originalCategory.permissionOverwrites.cache.map(overwrite => ({
                        id: overwrite.id,
                        allow: overwrite.allow,
                        deny: overwrite.deny
                    }))
                });
                return targetCategory;
            } catch (error) {
                console.error("Erro ao criar nova categoria (limite de canais do servidor?):", error);
                return null;
            }
        }
        counter++;
        if (counter > 20) return null;
    }
}

// ########################################################################
// ###  FUNÇÃO DE VERIFICAÇÃO DE ATRASOS (CORRIGIDA + PROTEÇÃO)        ###
// ########################################################################
async function verificarAtrasos(guild) {
    console.log("--- 🕵️ INICIANDO VERIFICAÇÃO DE ATRASOS (3+ DIAS) ---");

    const allChannels = guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    let movedCount = 0;
    const now = new Date();

    for (const [id, channel] of allChannels) {
        // 1. Se já está na categoria de atrasados, ignora
        if (channel.parentId === lateCategoryId) continue;

        // 2. [NOVO] SE ESTIVER NA CATEGORIA PROTEGIDA, IGNORA TOTALMENTE
        if (channel.parentId === ignoredCategoryId) continue;

        // 3. Verifica nome do canal (Veteranos ✅ e Novatos ❌)
        if (!channel.name.startsWith('✅・') && !channel.name.startsWith('❌・')) continue;

        try {
            const messages = await channel.messages.fetch({ limit: 20 });

            const lastLog = messages.find((m) => 
                m.author.id === client.user.id && 
                m.embeds.length > 0 && 
                m.embeds[0].title === "✅ Entrega Registrada" &&
                m.embeds[0].fields.some((f) => f.name === "Entregas adiantadas até")
            );

            let diffDays = 0;
            let razao = "";

            if (lastLog) {
                // --- CENÁRIO A: JÁ ENTREGOU ANTES ---
                const dateField = lastLog.embeds[0].fields.find((f) => f.name === "Entregas adiantadas até");
                const [dia, mes, ano] = dateField.value.split("/");
                const dataEntrega = new Date(ano, mes - 1, dia);

                const diffTime = now - dataEntrega;
                diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                razao = `atraso na entrega (${diffDays} dias)`;

            } else {
                // --- CENÁRIO B: FANTASMA (NUNCA ENTREGOU) ---
                const dataCriacao = new Date(channel.createdTimestamp);
                const diffTime = now - dataCriacao;
                diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                razao = `sem entregas desde a entrada há ${diffDays} dias`;
            }

            // === VERIFICAÇÃO: 3 DIAS OU MAIS ===
            if (diffDays >= 3) {
                console.log(`[ATRASO DETECTADO] Canal: ${channel.name} | Motivo: ${razao}. Movendo...`);

                await channel.setParent(lateCategoryId);

                await channel.send(`⚠️ **ATENÇÃO:** Este canal foi movido para a área de cobrança.\n**Motivo:** ${razao}.\nLimite máximo permitido sem registro: 3 dias. Regularize sua situação!`);

                movedCount++;
            }

        } catch (err) {
            console.error(`Erro ao verificar canal ${channel.name}:`, err);
        }
    }
    console.log(`--- FIM DA VERIFICAÇÃO. Canais movidos: ${movedCount} ---`);
    return movedCount;
}
// ########################################################################

const app = express();
app.get("/", (req, res) => { res.send("Bot está vivo!"); });
app.listen(3000, () => { console.log("Servidor web rodando."); });

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
    ],
});

client.once("clientReady", async () => {
    console.log(`Bot logado como ${client.user.tag}`);
    loadRecruitments();

    // --- AUTOMAÇÃO: Roda a verificação assim que liga ---
    const guild = client.guilds.cache.get(process.env.GUILD_ID);
    if (guild) {
        verificarAtrasos(guild);

        // --- E roda a cada 12 horas automaticamente ---
        setInterval(() => {
            verificarAtrasos(guild);
        }, 12 * 60 * 60 * 1000); 
    }
});

client.on("interactionCreate", async (interaction) => {
    try {
        // --- COMANDO MANUAL PARA VERIFICAR ATRASOS ---
        if (interaction.isCommand() && interaction.commandName === 'verificar-atrasos') {
            if (!interaction.member.roles.cache.has(managerRoleId) && !interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) { 
                return interaction.reply({ content: "Sem permissão.", ephemeral: true }); 
            }

            await interaction.deferReply({ ephemeral: true });
            const count = await verificarAtrasos(interaction.guild);
            await interaction.editReply({ content: `✅ Verificação concluída! **${count}** canais foram movidos para a categoria de atrasados (Critério: 3+ dias sem entrega ou desde a criação).` });
        }

        // --- PARTE 1: Comando /painel-registro ---
        if (interaction.isCommand() && interaction.commandName === "painel-registro") {
            const embed = new EmbedBuilder().setColor("#2F3136").setTitle("🧾 RECRUTAMENTO • BROOKLYN").setDescription("Para realizar o recrutamento, clique no botão abaixo e preencha com as seguintes informações:\n\n```txt\nSEU NOME:\nSEU ID (NA FLUXO):\nTELEFONE:\nRECRUTADOR:\n```").setImage("https://media.discordapp.net/attachments/1310970941018341405/1381890609031417866/PARA_USAR_O_PRESET_-_copie_o_preset_todo_-_aperte_F8_-_cole_o_preset_-_pressione_Enter_5.gif?ex=6912362b&is=6910e4ab&hm=5e75dd52386948b4f607a04253a2ff538a104df0588e69e6b4e1a4a7f2d5b2f0&=").setFooter({ text: "Bot Brooklyn - Copyright © 2025 LIN DaBrooklyn" });
            const button = new ButtonBuilder().setCustomId("iniciar_registro_btn").setLabel("Preencher Formulário").setStyle(ButtonStyle.Success).setEmoji("📝");
            const row = new ActionRowBuilder().addComponents(button);
            await interaction.channel.send({ embeds: [embed], components: [row] });
            await interaction.reply({ content: "Painel enviado!", ephemeral: true });
        }

        // 1.2 NOVO PAINEL DE VENDAS E ENCOMENDAS
        if (interaction.isCommand() && interaction.commandName === "painel-vendas") {
            if (interaction.channelId !== painelVendasChannelId) {
                return interaction.reply({ content: `⚠️ Esse comando deve ser usado no canal <#${painelVendasChannelId}>.`, ephemeral: true });
            }

            const embed = new EmbedBuilder()
                .setColor("#FFD700") // Dourado
                .setTitle("💰 BROOKLYN VENDAS & ENCOMENDAS 💰")
                .setDescription("**Registre aqui suas vendas e encomendas**\n\nClique em um dos botões abaixo para registrar uma venda ou realizar uma encomenda!")
                .setImage("https://media.discordapp.net/attachments/1310970941018341405/1387961164574490725/63204bdc-c92f-4ec5-8aca-442f2afa6c60.png?ex=692062d0&is=691f1150&hm=790b02efacc74f0caa54f5c32f9379664dec2684900d5fc411788a1f3d862683&=&format=webp&quality=lossless&width=1259&height=839") 
                .setFooter({ text: "Bot Brooklyn - Gestão de Vendas" });

            const btnVendas = new ButtonBuilder().setCustomId("btn_abrir_vendas").setLabel("VENDAS").setStyle(ButtonStyle.Success).setEmoji("💲");
            const btnEncomendas = new ButtonBuilder().setCustomId("btn_abrir_encomendas").setLabel("ENCOMENDAS").setStyle(ButtonStyle.Primary).setEmoji("📦");
            const row = new ActionRowBuilder().addComponents(btnVendas, btnEncomendas);

            await interaction.channel.send({ embeds: [embed], components: [row] });
            await interaction.reply({ content: "Painel de Vendas e Encomendas enviado!", ephemeral: true });
        }

        // ================================================================
        // --- PARTE 2: BOTÕES (ABERTURA DE MODAIS) ---
        // ================================================================
        if (interaction.isButton()) {
            if (interaction.customId === "iniciar_registro_btn") {
                const modal = new ModalBuilder().setCustomId("registro_modal").setTitle("Formulário de Registro");
                const nomeInput = new TextInputBuilder().setCustomId("nomeInput").setLabel("Nome").setStyle(TextInputStyle.Short).setRequired(true);
                const idInput = new TextInputBuilder().setCustomId("idInput").setLabel("Seu ID na Fluxo").setStyle(TextInputStyle.Short).setRequired(true);
                const telInput = new TextInputBuilder().setCustomId("telInput").setLabel("Telefone").setStyle(TextInputStyle.Short).setRequired(true);
                const recInput = new TextInputBuilder().setCustomId("recInput").setLabel("Recrutador").setStyle(TextInputStyle.Short).setRequired(true);
                modal.addComponents(new ActionRowBuilder().addComponents(nomeInput), new ActionRowBuilder().addComponents(idInput), new ActionRowBuilder().addComponents(telInput), new ActionRowBuilder().addComponents(recInput));
                await interaction.showModal(modal);
            }
            if (interaction.customId === "abrir_form_entrega_btn") {
                const modal = new ModalBuilder().setCustomId("entrega_modal").setTitle("Formulário de Entrega de Farm");
                const gameIdInput = new TextInputBuilder().setCustomId("gameIdInput").setLabel("ID do Jogo do Membro").setStyle(TextInputStyle.Short).setRequired(true);
                const itemInput = new TextInputBuilder().setCustomId("itemInput").setLabel("Item entregue").setStyle(TextInputStyle.Short).setRequired(true);
                const qtdInput = new TextInputBuilder().setCustomId("qtdInput").setLabel("Quantidade").setStyle(TextInputStyle.Short).setRequired(true);
                modal.addComponents(new ActionRowBuilder().addComponents(gameIdInput), new ActionRowBuilder().addComponents(itemInput), new ActionRowBuilder().addComponents(qtdInput));
                await interaction.showModal(modal);
            }
            if (interaction.customId === "btn_abrir_vendas") {
                const modal = new ModalBuilder().setCustomId("modal_reg_vendas").setTitle("Registro de Venda");
                const itensInput = new TextInputBuilder().setCustomId("itensVendaInput").setLabel("O que você vendeu?").setStyle(TextInputStyle.Paragraph).setRequired(true).setPlaceholder("Ex: 2x AK-47, 500 munições...");
                const valorInput = new TextInputBuilder().setCustomId("valorVendaInput").setLabel("Quanto recebeu?").setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder("Ex: 500k, 1.2kk...");
                modal.addComponents(new ActionRowBuilder().addComponents(itensInput), new ActionRowBuilder().addComponents(valorInput));
                await interaction.showModal(modal);
            }
            if (interaction.customId === "btn_abrir_encomendas") {
                const modal = new ModalBuilder().setCustomId("modal_reg_encomendas").setTitle("Registro de Encomenda");
                const produtoInput = new TextInputBuilder().setCustomId("encProdutoInput").setLabel("O que é a encomenda?").setStyle(TextInputStyle.Paragraph).setRequired(true).setPlaceholder("Ex: 50x Pólvora, 10x AK-47...");
                const valorInput = new TextInputBuilder().setCustomId("encValorInput").setLabel("Valor Fechado da Encomenda").setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder("Ex: 500k");
                const clienteInput = new TextInputBuilder().setCustomId("encClienteInput").setLabel("Nome e Telefone do Cliente").setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder("Ex: João (999-999)");
                const localInput = new TextInputBuilder().setCustomId("encLocalInput").setLabel("Área de Risco / De onde é?").setStyle(TextInputStyle.Short).setRequired(true);
                const dataInput = new TextInputBuilder().setCustomId("encDataInput").setLabel("Pra quando é a encomenda?").setStyle(TextInputStyle.Short).setRequired(true);
                modal.addComponents(
                    new ActionRowBuilder().addComponents(produtoInput),
                    new ActionRowBuilder().addComponents(valorInput),
                    new ActionRowBuilder().addComponents(clienteInput),
                    new ActionRowBuilder().addComponents(localInput),
                    new ActionRowBuilder().addComponents(dataInput)
                );
                await interaction.showModal(modal);
            }
        }

        // ================================================================
        // --- PARTE 3: PROCESSAMENTO DE MODAIS ---
        // ================================================================
        if (interaction.isModalSubmit()) {
            if (interaction.customId === "registro_modal") {
                await interaction.deferReply({ ephemeral: true });
                const nome = interaction.fields.getTextInputValue("nomeInput");
                const id = interaction.fields.getTextInputValue("idInput");
                const telefone = interaction.fields.getTextInputValue("telInput");
                const recrutadorIndicacao = interaction.fields.getTextInputValue("recInput");
                const userId = interaction.user.id;
                const approvalChannel = await client.channels.fetch(approvalChannelId).catch(() => null);
                if (!approvalChannel || approvalChannel.type !== ChannelType.GuildText) { console.error(`Canal de aprovação ${approvalChannelId} não encontrado.`); return interaction.editReply({ content: "Erro interno ao processar seu registro. Contate um admin." }); }
                const approvalEmbed = new EmbedBuilder().setColor("#FFA500").setTitle("Novo Recrutamento Brooklyn").setThumbnail(interaction.user.displayAvatarURL()).addFields({ name: "Nome", value: nome, inline: true }, { name: "ID na Fluxo", value: id, inline: true }, { name: "Telefone", value: telefone, inline: true }, { name: "Indicado por", value: recrutadorIndicacao, inline: false }).setImage("https://media.discordapp.net/attachments/1090643916212158524/1149467653655449730/GTA_SA_2023-09-07_19-33-28-707.jpg?ex=667e419b&is=667cf01b&hm=6a2b84cf2b322a420b721345d3c8c734e55e0906a5a04e67272719a797086ba0&=&format=webp&width=701&height=401").setFooter({ text: `ID do Recruta: ${userId} | Bot Brooklyn - Copyright © 2025 LIN DaBrooklyn` });
                const approveButton = new ButtonBuilder().setCustomId(`aprovar_recruta_${userId}`).setLabel("Aprovar").setStyle(ButtonStyle.Success).setEmoji("✅");
                const rejectButton = new ButtonBuilder().setCustomId(`rejeitar_recruta_${userId}`).setLabel("Rejeitar").setStyle(ButtonStyle.Danger).setEmoji("❌");
                const approvalRow = new ActionRowBuilder().addComponents(approveButton, rejectButton);
                try {
                    const approvalMessage = await approvalChannel.send({ embeds: [approvalEmbed], components: [approvalRow] });
                    pendingApprovals.set(userId, { nome, id, telefone, recrutadorIndicacao, member: interaction.member, timestamp: Date.now(), approvalMessageId: approvalMessage.id });
                    await interaction.editReply({ content: "Seu registro foi enviado para aprovação da gerência!" });
                } catch (sendError) { console.error("Erro ao enviar para canal de aprovação:", sendError); await interaction.editReply({ content: "Erro ao enviar seu registro para aprovação. Contate um admin." }); }
            }

            if (interaction.customId === "entrega_modal") {
                console.log("\n--- [DEBUG] INICIANDO REGISTRO DE ENTREGA (PARTE 5) ---");
                await interaction.deferReply({ ephemeral: true });
                const gameId = interaction.fields.getTextInputValue("gameIdInput");
                const itemEntregue = interaction.fields.getTextInputValue("itemInput").toLowerCase().trim();
                const quantidadeEntregue = parseInt(interaction.fields.getTextInputValue("qtdInput"));
                const gerente = interaction.member;

                const targetChannel = interaction.guild.channels.cache.find((channel) => channel.type === ChannelType.GuildText && channel.name.endsWith(`-${gameId}`));
                if (!targetChannel) { return interaction.editReply({ content: `Não encontrei um canal de registro para o ID de jogo "${gameId}" em todo o servidor. Verifique se o ID está correto.` }); }

                const memberPermission = targetChannel.permissionOverwrites.cache.find((overwrite) => overwrite.type === OverwriteType.Member && overwrite.id !== interaction.guild.ownerId);
                if (!memberPermission) { return interaction.editReply({ content: `Não consegui identificar o dono do canal ${targetChannel}. (Verifique se o usuário foi adicionado às permissões do canal).` }); }
                const targetMember = await interaction.guild.members.fetch(memberPermission.id);
                if (!targetMember) { return interaction.editReply({ content: "O dono do canal não foi encontrado no servidor." }); }
                const messages = await targetChannel.messages.fetch({ limit: 50 });
                const lastLog = messages.find((m) => m.author.id === client.user.id && m.embeds[0]?.title === "✅ Entrega Registrada" && m.embeds[0]?.fields.some((f) => f.name === "Entregas adiantadas até"));
                const isFirstFarm = !lastLog;
                let dataBase;
                if (lastLog) { const dateField = lastLog.embeds[0].fields.find((f) => f.name === "Entregas adiantadas até"); const [dia, mes, ano] = dateField.value.split("/"); dataBase = new Date(ano, mes - 1, dia); }
                else { dataBase = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })); dataBase.setDate(dataBase.getDate() - 1); }

                let diasAdiantados;
                let pagamentoDevido;
                let itemDisplay = itemEntregue;
                let validRule = null;
                let total400kPayments_completo = 0;

                const isCompletoEntry = itemEntregue === "completo";

                if (isCompletoEntry) {
                    diasAdiantados = quantidadeEntregue;
                    if (!diasAdiantados || diasAdiantados <= 0) { return interaction.editReply({ content: "Quantidade inválida. Para 'completo', a quantidade deve ser o número de dias a adiantar (ex: 6)." }); }
                    pagamentoDevido = `Registro manual de ${diasAdiantados} dia(s)`;
                    itemDisplay = `${diasAdiantados} dia(s)`;
                    if (!isFirstFarm) { total400kPayments_completo = diasAdiantados; }
                } else {
                    for (const dayRule of Object.values(farmRules)) {
                        if (dayRule) {
                            const isCorrectItem = itemEntregue === dayRule.item || dayRule.aliases.includes(itemEntregue);
                            const isCorrectQty = quantidadeEntregue > 0 && quantidadeEntregue % dayRule.units === 0;
                            if (isCorrectItem && isCorrectQty) { validRule = dayRule; break; }
                        }
                    }
                    if (!validRule) { return interaction.editReply({ content: `Item ou quantidade inválida. Verifique o item "${itemEntregue}" e a quantidade "${quantidadeEntregue}" com a tabela. (Ex: "pólvora" com "1000" ou "2000").` }); }
                    const pacotesEntregues = quantidadeEntregue / validRule.units;
                    diasAdiantados = validRule.days * pacotesEntregues;
                    pagamentoDevido = `${pacotesEntregues}x ${validRule.value}`;
                    itemDisplay = `${quantidadeEntregue} ${itemEntregue}`;
                    if (isFirstFarm) { pagamentoDevido = "1 PT + 50 Muni"; }
                }

                const novaData = new Date(dataBase);
                novaData.setDate(novaData.getDate() + diasAdiantados);

                if (novaData.getDay() === 0) {
                    console.log(`[DEBUG] Data final caiu no Domingo. Pulando para Segunda.`);
                    novaData.setDate(novaData.getDate() + 1);
                }

                if (isFirstFarm) {
                    await targetChannel.send(`🎉 Parabéns, ${targetMember}! Você entregou seu primeiro farm e recebeu um novo cargo!`).catch(console.error);
                    try { if (!targetMember.roles.cache.has(firstFarmRoleId)) { await targetMember.roles.add(firstFarmRoleId); } } catch (roleError) { console.error("Erro ao tentar adicionar o cargo de farm:", roleError); await targetChannel.send(`⚠️ **Aviso:** Não consegui adicionar o cargo de farm para ${targetMember}. (Verifique as permissões).`).catch(console.error); }
                    try { if (targetChannel.name.startsWith("❌・")) { const newName = targetChannel.name.replace("❌・", "✅・"); await targetChannel.setName(newName); } } catch (renameError) { console.error("Erro ao tentar renomear o canal:", renameError); await targetChannel.send(`⚠️ **Aviso:** Não consegui renomear este canal. (Verifique as permissões de 'Gerenciar Canal').`).catch(console.error); }
                }

                if (!isCompletoEntry) {
                    try {
                        const chestChannel = await client.channels.fetch(chestLogChannelId);
                        if (chestChannel && chestChannel.type === ChannelType.GuildText) {
                            let logColor = "Green";
                            let paymentValue = `**+** ${pagamentoDevido}`;
                            if (isFirstFarm) { logColor = "Red"; paymentValue = `**-** ${pagamentoDevido}`; }
                            const logEmbed = new EmbedBuilder().setColor(logColor).setTitle("Log de Movimentação do Baú").setDescription(`Registrado por: ${gerente}`).addFields({ name: "Item Adicionado (Farm Recebido)", value: `**+** ${itemDisplay} (de ${targetChannel})` }, { name: "Pagamento (Movimentação)", value: paymentValue }).setTimestamp();
                            await chestChannel.send({ embeds: [logEmbed] });
                        }
                    } catch (logError) { console.error("Erro ao tentar logar no canal do baú:", logError); await interaction.followUp({ content: "Entrega registrada, mas falhei em enviar o log para o baú da gerência.", ephemeral: true }).catch(console.error); }
                }

                const notaFiscalEmbed = new EmbedBuilder().setColor("Green").setTitle("✅ Entrega Registrada").addFields({ name: `Membro:`, value: `${targetMember}`, inline: false }, { name: "Item Entregue", value: itemDisplay, inline: true }, { name: "Equivale a", value: `${diasAdiantados} dia(s) de farm`, inline: true }, { name: "Gerente Pagador", value: `${gerente}`, inline: true }, { name: "💰 Pagamento Devido", value: pagamentoDevido, inline: false }, { name: "Entregas adiantadas até", value: novaData.toLocaleDateString("pt-BR"), inline: false }).setTimestamp();
                await targetChannel.send({ embeds: [notaFiscalEmbed] }).catch(console.error);

                if (!isFirstFarm) {
                    try {
                        const paymentChannel = await client.channels.fetch(paymentLogChannelId);
                        if (!paymentChannel || paymentChannel.type !== ChannelType.GuildText) { console.error(`Canal de log de pagamento (${paymentLogChannelId}) não encontrado ou não é um canal de texto.`); } else {
                            if (isCompletoEntry) {
                                for (let i = 0; i < total400kPayments_completo; i++) {
                                    let logMessage = `Pagamento pendente 400k ${targetChannel.toString()} (Completo ${i + 1}/${total400kPayments_completo})`;
                                    await paymentChannel.send(logMessage);
                                    if (i < total400kPayments_completo - 1) { await new Promise(resolve => setTimeout(resolve, 500)); }
                                }
                            } else if (validRule) {
                                let logMessage = `Pagamento pendente ${pagamentoDevido} ${targetChannel.toString()}`;
                                await paymentChannel.send(logMessage);
                            }
                        }
                    } catch (paymentLogError) { console.error("Erro ao enviar log de pagamento pendente (lógica híbrida):", paymentLogError); }
                }
                await interaction.editReply({ content: `Entrega para ${targetMember} registrada com sucesso no canal ${targetChannel}!` });
            }

            if (interaction.customId === "modal_reg_vendas") {
                await interaction.deferReply({ ephemeral: true });
                const itens = interaction.fields.getTextInputValue("itensVendaInput");
                const valor = interaction.fields.getTextInputValue("valorVendaInput");
                const vendedor = interaction.user;
                const channel = await client.channels.fetch(logVendasChannelId).catch(() => null);
                if (!channel || channel.type !== ChannelType.GuildText) { return interaction.editReply({ content: "Erro: Canal de log de vendas não encontrado." }); }
                const vendaEmbed = new EmbedBuilder().setColor("#00FF00").setTitle("💸 Nova Venda Registrada").setThumbnail(vendedor.displayAvatarURL()).addFields({ name: "Vendedor", value: `${vendedor}`, inline: false }, { name: "Itens Vendidos", value: itens, inline: false }, { name: "Valor Recebido", value: valor, inline: false }).setTimestamp();
                await channel.send({ embeds: [vendaEmbed] });
                await interaction.editReply({ content: "Venda registrada com sucesso!" });
            }

            if (interaction.customId === "modal_reg_encomendas") {
                await interaction.deferReply({ ephemeral: true });
                const produto = interaction.fields.getTextInputValue("encProdutoInput");
                const valor = interaction.fields.getTextInputValue("encValorInput");
                const cliente = interaction.fields.getTextInputValue("encClienteInput");
                const local = interaction.fields.getTextInputValue("encLocalInput");
                const data = interaction.fields.getTextInputValue("encDataInput");
                const responsavel = interaction.user;
                const channel = await client.channels.fetch(logEncomendasChannelId).catch(() => null);
                if (!channel || channel.type !== ChannelType.GuildText) { return interaction.editReply({ content: "Erro: Canal de log de encomendas não encontrado." }); }
                const encomendaEmbed = new EmbedBuilder().setColor("#5865F2").setTitle("📦 Nova Encomenda Registrada").setThumbnail(responsavel.displayAvatarURL()).addFields({ name: "Responsável pela Encomenda", value: `${responsavel}`, inline: false }, { name: "📦 Encomenda (Produto)", value: produto, inline: false }, { name: "💰 Valor Fechado", value: valor, inline: false }, { name: "👤 Cliente/Contato", value: cliente, inline: true }, { name: "📍 Área de Risco / Local", value: local, inline: true }, { name: "📅 Para Quando?", value: data, inline: false }).setTimestamp();
                await channel.send({ embeds: [encomendaEmbed] });
                await interaction.editReply({ content: "Encomenda registrada com sucesso!" });
            }
        }

        // --- PARTE 3.5: Handlers dos botões APROVAR/REJEITAR (LÓGICA DE RECRUTAMENTO) ---
        if (interaction.isButton()) {
            const [action, type, recruitUserId] = interaction.customId.split('_');
            if (type === 'recruta' && (action === 'aprovar' || action === 'rejeitar')) {
                const recruitData = pendingApprovals.get(recruitUserId);
                if (!recruitData) { try { const disabledRow = ActionRowBuilder.from(interaction.message.components[0]); disabledRow.components.forEach(comp => comp.setDisabled(true)); await interaction.update({ components: [disabledRow] }).catch(() => { }); } catch { await interaction.deferUpdate().catch(() => { }); } return interaction.followUp({ content: "Não encontrei os dados deste registro (talvez o bot tenha reiniciado?). Peça para o membro se registrar de novo.", ephemeral: true }); }
                const approver = interaction.member;
                const { nome, id, telefone, recrutadorIndicacao, member: recruitMemberObject, approvalMessageId } = recruitData;

                if (action === 'aprovar') {
                    const finalRow = ActionRowBuilder.from(interaction.message.components[0]);
                    finalRow.components.forEach(comp => comp.setDisabled(true));
                    await interaction.update({ components: [finalRow] }).catch(console.error);
                    const approvedEmbed = EmbedBuilder.from(interaction.message.embeds[0]).setColor("Green").setTitle("Recrutamento APROVADO").setFields(interaction.message.embeds[0].fields || []).addFields({ name: "Aprovado por", value: `${approver}` });
                    await interaction.message.edit({ embeds: [approvedEmbed], components: [finalRow] }).catch(console.error);

                    const specificMessage = `# ROTAS DIÁRIAS:\n\n**→SEGUNDA-FEIRA:** uma rota completa pólvora "1.000 pólvora"\npagamento 400k\n**→TERÇA-FEIRA:** uma rota completa cartucho de fuzil "500 cartucho"\npagamento 400k\n**→QUARTA-FEIRA:** uma rota completa cartucho de sub metralhadora "500 cartucho"\npagamento 400k\n**→QUINTA-FEIRA:** uma rota completa projetil de fuzil "500 projetil"\npagamento 400k\n**→SEXTA-FEIRA:** uma rota completa projetil de sub metralhadora "500"\npagamento 400k\n**→SÁBADO:** duas rota completa de pólvora "2.000"\npagamento 800k\n\nPara fabricar, siga na seguinte ordem:\n1) crie o cartucho de carga com pólvora e cartucho;\n2) unifique a carga de cartucho com o projétil.\n\nDúvidas? Peça auxílio na nossa rádio pela frequência 111.\n\n#  ⚠️⚠️ ATENÇÃO! ⚠️⚠️\n🚫**PROIBIDO BRINCADEIRA DE ROLAS NO ESTACIONAMENTO (QUEM QUISER BRINCAR DE ROLAS TEM LIVRE ACESSO À QUADRA DE TÊNIS)\n🚫PROIBIDO PINTAR VEÍCULOS QUE ESTIVEREM NO TERRITÓRIO DA BK SEM CONSULTAR POSSIBILIDADE PELA RÁDIO!\n🚫EXTREMAMENTE PROIBIDO DAR FUGA PARA DENTRO DA FAC (sujeito a PD imediato)\n🚫CARROS DE SERVIDORES PÚBLICOS NA BK? Nem pensar!\nPM, PF, BOMBEIROS, SAMU, STF etc\n🚫PROIBIDO SAQUEAR DENTRO DA FAC (CASO SEJA NECESSÁRIO, CHAME UM <@&1090643787933565053>)\n⚠️SEGUIR A TABELA DE PREÇOS QUE ESTÁ EM <#1090643789674184747>**\n\n## A Quantidade de itens que é permitida a retirada do baú de membro por dia é:\n\n### 1 Rádio\n### 1 Celular\n### 3 Metanfetaminas\n### 3 Cocainas\n### 2 Cordas\n### 1 Roupa\n### 6 Mochilas\n### 3 Kit de Reparo\n\n*Se a retirada for maior que a permitida por dia, o Player estará sujeito a ADVERTÊNCIA! Se a quantidade for considerada abusiva, tomará PD e levará BAN da FLUXO por caixa 2.*\nEsses itens são para iniciantes mas em caso de emergência ou alta necessidade você pode pegar. Não abuse do <#1353396503024111792>.\nSe faltar algum item no Baú, informe algum <@&1090643787933565053> na rádio 111.`;

                    const categoriaFinal = await getAvailableCategory(interaction.guild, farmCategoryId);
                    if (!categoriaFinal) { await interaction.followUp({ content: `❌ **ERRO CRÍTICO NO SERVIDOR:** O servidor atingiu o limite máximo de 500 canais do Discord ou todas as categorias estão cheias. Delete canais antigos!`, ephemeral: true }); return; }
                    const channelPrefix = '❌・';
                    const nomeDoCanal = `${channelPrefix}${nome.toLowerCase().replace(/\s+/g, "-")}-${id}`;
                    let novoCanal;
                    try {
                        novoCanal = await interaction.guild.channels.create({
                            name: nomeDoCanal,
                            type: ChannelType.GuildText,
                            parent: categoriaFinal.id,
                            permissionOverwrites: [
                                { id: interaction.guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
                                { id: recruitUserId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] },
                                { id: managerRoleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] }
                            ]
                        });
                    } catch (channelError) { console.error("Erro ao criar canal após aprovação:", channelError); await interaction.followUp({ content: `ERRO ao criar o canal do recruta (Limite de 500 canais do servidor atingido?).`, ephemeral: true }); return; }

                    if (recruitMemberObject) {
                        try { if (recruitMemberObject.roles.cache.has(preRegisterRoleId)) { await recruitMemberObject.roles.remove(preRegisterRoleId); } await recruitMemberObject.roles.add(postRegisterRoleId); } catch (roleError) { console.error("Erro ao trocar cargos pós-aprovação:", roleError); await novoCanal.send("⚠️ **Aviso:** Ocorreu um erro ao atualizar os cargos do membro.").catch(console.error); }
                        try { const novoApelido = `『OL』 ${nome} | ${id}`; await recruitMemberObject.setNickname(novoApelido); } catch (nickError) { console.error("Falha ao setar apelido pós-aprovação:", nickError); await novoCanal.send("⚠️ **Aviso:** Não foi possível alterar o apelido...").catch(console.error); }
                    } else { console.warn(`Objeto Member para ${recruitUserId} não encontrado ao finalizar registro.`); await novoCanal.send("⚠️ **Aviso:** Não foi possível verificar/atualizar cargos e apelido do membro (objeto não encontrado).").catch(console.error); }

                    const fichaEmbed = new EmbedBuilder().setColor("#00AE86").setTitle(`📄 Ficha de Registro - ${nome}`).setThumbnail(recruitMemberObject?.user?.displayAvatarURL() || interaction.guild.iconURL()).addFields({ name: "👤 Nome", value: nome, inline: true }, { name: "🆔 ID", value: id, inline: true }, { name: "📞 Telefone", value: telefone, inline: true }, { name: "👨‍✈️ Recrutador (Aprovador)", value: `${approver}`, inline: false }).setFooter({ text: `Recruta ID: ${recruitUserId}` }).setTimestamp();
                    await novoCanal.send({ embeds: [fichaEmbed] }).catch(console.error);
                    await novoCanal.send(specificMessage).catch(console.error);
                    try { playChannel = await client.channels.fetch(approvalChannelId); if (approvalChan && approvalMessageId) { const originalMsg = await approvalChan.messages.fetch(approvalMessageId).catch(() => null); if (originalMsg) { await originalMsg.delete(); } } } catch (deleteError) { console.error("Erro ao tentar deletar msg de aprovação:", deleteError); }
                    pendingApprovals.delete(recruitUserId);
                    if (!recruitmentsData[approver.id]) { recruitmentsData[approver.id] = []; }
                    recruitmentsData[approver.id].push({ recruitUserId: recruitUserId, recruitTag: recruitMemberObject?.user?.tag || 'Tag Desconhecida', recruitGameId: id, recruitName: nome, approverTag: approver.user.tag, timestamp: Date.now() });
                    saveRecruitments();
                    await interaction.followUp({ content: `Recruta ${nome} | ${id} aprovado. Canal ${novoCanal} criado com sucesso na área de FARME! (Categoria: ${categoriaFinal.name})`, ephemeral: true });
                    console.log(`Recruta ${nome} | ${id} (User ID: ${recruitUserId}) aprovado por ${approver.user.tag}, canal criado.`);
                } else {
                    try { await interaction.message.delete(); } catch (deleteError) { console.error("Erro ao deletar mensagem de rejeição:", deleteError); await interaction.reply({ content: "Rejeitado, mas não consegui apagar a mensagem original.", ephemeral: true }).catch(console.error); }
                    try { const recruitUser = await client.users.fetch(recruitUserId); await recruitUser.send(`Seu registro na Brooklyn foi rejeitado pela gerência. Motivo não especificado.`).catch(console.warn); } catch (dmError) { console.warn(`Não foi possível encontrar ou enviar DM para o recruta rejeitado ${recruitUserId}`); }
                    pendingApprovals.delete(recruitUserId);
                    await interaction.followUp({ content: `Recruta ${nome} | ${id} rejeitado com sucesso.`, ephemeral: true }).catch(async () => { await interaction.reply({ content: `Recruta ${nome} | ${id} rejeitado com sucesso.`, ephemeral: true }).catch(console.error); });
                    console.log(`Recruta ${nome} | ${id} (User ID: ${recruitUserId}) rejeitado por ${approver.user.tag}`);
                }
            }
        }

        if (interaction.isCommand() && interaction.commandName === 'relatoriorec') {
            if (interaction.channelId !== reportChannelId) { return interaction.reply({ content: `Este comando só pode ser usado no canal de relatórios de recrutamento.`, ephemeral: true }); }
            await interaction.deferReply();
            loadRecruitments();
            const weeklyCounts = {};
            let totalRecruits = 0;
            const recruiterMentions = {};
            for (const approverId in recruitmentsData) {
                const recruitments = recruitmentsData[approverId];
                let count = recruitments.length;
                let currentApproverMention = `<@${approverId}>`;
                totalRecruits += count;
                if (count > 0) {
                    try { const approverMember = await interaction.guild.members.fetch(approverId); currentApproverMention = approverMember.toString(); } catch { currentApproverMention = recruitments[0]?.approverTag || `<@${approverId}>`; }
                    weeklyCounts[approverId] = { count: count };
                    recruiterMentions[approverId] = currentApproverMention;
                }
            }
            const sortedRecruiters = Object.entries(weeklyCounts).sort(([, a], [, b]) => b.count - a.count);
            let reportString = `# 🎢 ***BROOKLYN RECRUTAMENTOS*** 🎢\n# **Relatório Total de Recrutamentos**\n\n`;
            if (sortedRecruiters.length > 0) {
                reportString += `**RECRUTADORES (GERAL)**\n`;
                sortedRecruiters.forEach(([id, data]) => { reportString += `${recruiterMentions[id]} - ${data.count} Recrutamento${data.count > 1 ? 's' : ''}\n`; });
                reportString += `\nTOTAL DE RECRUTAMENTOS REALIZADOS : ${totalRecruits}\n\n`;
                const topCount = sortedRecruiters[0][1].count;
                const leaders = sortedRecruiters.filter(([, data]) => data.count === topCount);
                const leaderMentions = leaders.map(([id]) => recruiterMentions[id]).join(', ');
                reportString += `Parabéns ao recrutador que mais trouxe sangue novo pra BROOKLYN! 👏🔥\n🏅 Respeito máximo ao líder em Recrutamentos (Geral): ${leaderMentions}\n\n`;
            } else { reportString += "**RECRUTADORES (GERAL)**\nNenhum recrutamento registrado.\n\n"; }
            reportString += "É a BROOKLYN MEU CHAPA!!\nUnidade de Recrutamento sempre voando alto! 🦅🔥\n||@everyone||";
            await interaction.editReply({ content: reportString });
        }

        if (interaction.isCommand() && interaction.commandName === 'detalhesrec') {
            if (!interaction.member.roles.cache.has(managerRoleId) && !interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) { return interaction.reply({ content: "Você não tem permissão para ver os detalhes de recrutamento.", ephemeral: true }); }
            if (interaction.channelId !== reportChannelId) { return interaction.reply({ content: `Este comando só pode ser usado no canal de relatórios de recrutamento.`, ephemeral: true }); }
            await interaction.deferReply({ ephemeral: false }); loadRecruitments();
            const specificRecruiterUser = interaction.options.getUser('recrutador'); const embedsToSend = [];
            if (specificRecruiterUser) {
                const recruiterId = specificRecruiterUser.id; const recruitments = recruitmentsData[recruiterId] || []; if (recruitments.length === 0) { await interaction.editReply({ content: `${specificRecruiterUser} não realizou nenhum recrutamento registrado.` }); return; }
                const detailEmbed = new EmbedBuilder().setColor("#3498DB").setTitle(`Detalhes de Recrutamento - ${specificRecruiterUser.tag}`).setTimestamp(); let description = "";
                for (const rec of recruitments) {
                    const date = new Date(rec.timestamp).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }); let recruitMention = rec.recruitTag || `<@${rec.recruitUserId}>`;
                    try { const recruitMember = await interaction.guild.members.fetch(rec.recruitUserId); recruitMention = recruitMember.toString(); } catch { }
                    const line = `- **Recruta:** ${recruitMention} (ID: ${rec.recruitGameId}) - **Data:** ${date}\n`;
                    if (description.length + line.length > 4090) { detailEmbed.setDescription(description); embedsToSend.push(EmbedBuilder.from(detailEmbed)); description = line; detailEmbed.setDescription(null); } else { description += line; }
                }
                detailEmbed.setDescription(description); embedsToSend.push(detailEmbed);
            } else {
                let currentEmbed = new EmbedBuilder().setColor("#3498DB").setTitle(`Detalhes de Recrutamento - Todos`).setTimestamp(); let fieldCount = 0; let characterCount = 0;
                for (const recruiterId in recruitmentsData) {
                    const recruitments = recruitmentsData[recruiterId]; if (!recruitments || recruitments.length === 0) continue;
                    let recruiterDisplay = `ID: ${recruiterId}`; try { const recruiterMember = await interaction.guild.members.fetch(recruiterId); recruiterDisplay = recruiterMember.displayName; } catch { recruiterDisplay = recruitments[0]?.approverTag || `ID: ${recruiterId}`; console.warn(`Não foi possível buscar o membro recrutador ${recruiterId} para /detalhesrec, usando fallback: ${recruiterDisplay}`); }
                    let fieldValue = ""; for (const rec of recruitments) {
                        const date = new Date(rec.timestamp).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }); let recruitMention = rec.recruitTag || `<@${rec.recruitUserId}>`;
                        try { const recruitMember = await interaction.guild.members.fetch(rec.recruitUserId); recruitMention = recruitMember.toString(); } catch { }
                        const line = `- ${recruitMention} (ID: ${rec.recruitGameId}) - ${date}\n`;
                        if (fieldValue.length + line.length > 1020) { fieldValue += '... (mais)\n'; break; } else { fieldValue += line; }
                    }
                    const fieldName = `Recrutador: ${recruiterDisplay}`;
                    if (fieldCount >= 24 || characterCount + fieldName.length + fieldValue.length > 5500) { embedsToSend.push(EmbedBuilder.from(currentEmbed)); currentEmbed = new EmbedBuilder().setColor("#3498DB").setTitle(`Detalhes de Recrutamento - Todos (Cont.)`).setTimestamp(); fieldCount = 0; characterCount = 0; }
                    currentEmbed.addFields({ name: fieldName, value: fieldValue || "Nenhum recruta encontrado." }); fieldCount++; characterCount += fieldName.length + fieldValue.length;
                } if (fieldCount > 0) { embedsToSend.push(currentEmbed); } if (embedsToSend.length === 0) { await interaction.editReply({ content: "Nenhum recrutamento detalhado encontrado." }); return; }
            }
            await interaction.editReply({ embeds: [embedsToSend.shift()] }); for (const embed of embedsToSend) { await interaction.followUp({ embeds: [embed] }); await new Promise(resolve => setTimeout(resolve, 500)); }
        }

    } catch (error) {
        console.error("Erro geral na interação:", error);
        const interactionContext = interaction.isCommand() || interaction.isButton() || interaction.isModalSubmit() ? interaction : null;
        if (interactionContext) {
            if (interactionContext.replied || interactionContext.deferred) {
                await interactionContext.followUp({ content: 'Ocorreu um erro ao processar sua solicitação.', ephemeral: true }).catch(console.error);
            } else {
                await interactionContext.reply({ content: 'Ocorreu um erro ao processar sua solicitação.', ephemeral: true }).catch(console.error);
            }
        }
    }
});

client.login(process.env.DISCORD_TOKEN);
