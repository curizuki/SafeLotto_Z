pragma solidity ^0.8.24;

import { FHE, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract SafeLotto is ZamaEthereumConfig {
    struct LotteryTicket {
        euint32 encryptedNumbers;
        address player;
        uint256 timestamp;
        uint32 decryptedResult;
        bool isClaimed;
    }

    struct LotteryRound {
        uint256 roundId;
        uint256 ticketPrice;
        uint256 prizePool;
        uint256 startTime;
        uint256 endTime;
        bool isCompleted;
    }

    mapping(uint256 => LotteryRound) public rounds;
    mapping(uint256 => mapping(address => LotteryTicket)) public tickets;
    mapping(uint256 => address[]) public roundPlayers;
    mapping(uint256 => uint32) public winningNumbers;

    uint256 public currentRoundId;
    uint256 public constant MAX_NUMBERS = 6;
    uint256 public constant MAX_NUMBER_VALUE = 50;

    event RoundCreated(uint256 roundId, uint256 ticketPrice, uint256 startTime, uint256 endTime);
    event TicketPurchased(uint256 roundId, address player, euint32 encryptedNumbers);
    event RoundCompleted(uint256 roundId, uint32 winningNumber);
    event PrizeClaimed(uint256 roundId, address player, uint256 amount);

    constructor() ZamaEthereumConfig() {
        currentRoundId = 1;
    }

    function createRound(
        uint256 ticketPrice,
        uint256 startTime,
        uint256 endTime
    ) external {
        require(startTime > block.timestamp, "Start time must be in the future");
        require(endTime > startTime, "End time must be after start time");
        
        rounds[currentRoundId] = LotteryRound({
            roundId: currentRoundId,
            ticketPrice: ticketPrice,
            prizePool: 0,
            startTime: startTime,
            endTime: endTime,
            isCompleted: false
        });
        
        emit RoundCreated(currentRoundId, ticketPrice, startTime, endTime);
        currentRoundId++;
    }

    function purchaseTicket(
        uint256 roundId,
        externalEuint32 encryptedNumbers,
        bytes calldata inputProof
    ) external payable {
        require(rounds[roundId].roundId != 0, "Round does not exist");
        require(block.timestamp >= rounds[roundId].startTime, "Round has not started");
        require(block.timestamp <= rounds[roundId].endTime, "Round has ended");
        require(msg.value == rounds[roundId].ticketPrice, "Incorrect ticket price");
        require(!tickets[roundId][msg.sender].isClaimed, "Player already has a ticket");

        require(FHE.isInitialized(FHE.fromExternal(encryptedNumbers, inputProof)), "Invalid encrypted input");
        
        tickets[roundId][msg.sender] = LotteryTicket({
            encryptedNumbers: FHE.fromExternal(encryptedNumbers, inputProof),
            player: msg.sender,
            timestamp: block.timestamp,
            decryptedResult: 0,
            isClaimed: false
        });
        
        FHE.allowThis(tickets[roundId][msg.sender].encryptedNumbers);
        FHE.makePubliclyDecryptable(tickets[roundId][msg.sender].encryptedNumbers);
        
        rounds[roundId].prizePool += msg.value;
        roundPlayers[roundId].push(msg.sender);
        
        emit TicketPurchased(roundId, msg.sender, tickets[roundId][msg.sender].encryptedNumbers);
    }

    function completeRound(
        uint256 roundId,
        bytes memory abiEncodedWinningNumbers,
        bytes memory decryptionProof
    ) external {
        require(rounds[roundId].roundId != 0, "Round does not exist");
        require(block.timestamp > rounds[roundId].endTime, "Round has not ended");
        require(!rounds[roundId].isCompleted, "Round already completed");
        
        bytes32[] memory cts = new bytes32[](roundPlayers[roundId].length);
        for (uint i = 0; i < roundPlayers[roundId].length; i++) {
            cts[i] = FHE.toBytes32(tickets[roundId][roundPlayers[roundId][i]].encryptedNumbers);
        }
        
        FHE.checkSignatures(cts, abiEncodedWinningNumbers, decryptionProof);
        
        uint32[] memory decodedNumbers = abi.decode(abiEncodedWinningNumbers, (uint32[]));
        require(decodedNumbers.length == MAX_NUMBERS, "Invalid number of winning numbers");
        
        for (uint i = 0; i < MAX_NUMBERS; i++) {
            require(decodedNumbers[i] <= MAX_NUMBER_VALUE, "Winning number out of range");
        }
        
        winningNumbers[roundId] = decodedNumbers[0];
        rounds[roundId].isCompleted = true;
        
        emit RoundCompleted(roundId, winningNumbers[roundId]);
    }

    function claimPrize(uint256 roundId) external {
        require(rounds[roundId].roundId != 0, "Round does not exist");
        require(rounds[roundId].isCompleted, "Round not completed");
        require(!tickets[roundId][msg.sender].isClaimed, "Prize already claimed");
        
        uint32 playerNumber = abi.decode(
            FHE.decrypt(tickets[roundId][msg.sender].encryptedNumbers), 
            (uint32)
        );
        
        require(playerNumber == winningNumbers[roundId], "Not a winning ticket");
        
        uint256 prizeAmount = rounds[roundId].prizePool;
        tickets[roundId][msg.sender].isClaimed = true;
        
        payable(msg.sender).transfer(prizeAmount);
        
        emit PrizeClaimed(roundId, msg.sender, prizeAmount);
    }

    function getTicket(uint256 roundId, address player) external view returns (
        euint32 encryptedNumbers,
        uint256 timestamp,
        uint32 decryptedResult,
        bool isClaimed
    ) {
        require(rounds[roundId].roundId != 0, "Round does not exist");
        require(tickets[roundId][player].player != address(0), "Ticket does not exist");
        
        return (
            tickets[roundId][player].encryptedNumbers,
            tickets[roundId][player].timestamp,
            tickets[roundId][player].decryptedResult,
            tickets[roundId][player].isClaimed
        );
    }

    function getRoundPlayers(uint256 roundId) external view returns (address[] memory) {
        require(rounds[roundId].roundId != 0, "Round does not exist");
        return roundPlayers[roundId];
    }

    function getWinningNumber(uint256 roundId) external view returns (uint32) {
        require(rounds[roundId].roundId != 0, "Round does not exist");
        require(rounds[roundId].isCompleted, "Round not completed");
        return winningNumbers[roundId];
    }
}

