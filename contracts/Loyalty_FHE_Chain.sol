pragma solidity ^0.8.24;
import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract LoyaltyFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public providers;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    uint256 public currentBatchId;
    bool public batchOpen;

    struct EncryptedUserData {
        euint32 encryptedSpending;
        euint32 encryptedPoints;
    }
    mapping(address => EncryptedUserData) public userEncryptedData;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event PauseToggled(bool paused);
    event CooldownSecondsSet(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 batchId);
    event BatchClosed(uint256 batchId);
    event UserSpendingAndPointsSubmitted(address indexed user, uint256 batchId);
    event DecryptionRequested(uint256 indexed requestId, uint256 batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 batchId, uint256 totalSpending, uint256 totalPoints);

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchNotOpen();
    error InvalidBatchId();
    error ReplayAttempt();
    error StateMismatch();
    error InvalidProof();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkSubmissionCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        providers[owner] = true;
        cooldownSeconds = 60; // Default cooldown
        emit ProviderAdded(owner);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address previousOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(previousOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PauseToggled(_paused);
    }

    function setCooldownSeconds(uint256 _cooldownSeconds) external onlyOwner {
        uint256 oldCooldown = cooldownSeconds;
        cooldownSeconds = _cooldownSeconds;
        emit CooldownSecondsSet(oldCooldown, _cooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        batchOpen = true;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        batchOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function submitUserSpendingAndPoints(
        euint32 _encryptedSpending,
        euint32 _encryptedPoints
    ) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (!batchOpen) revert BatchNotOpen();

        _initIfNeeded(_encryptedSpending);
        _initIfNeeded(_encryptedPoints);

        userEncryptedData[msg.sender] = EncryptedUserData(_encryptedSpending, _encryptedPoints);
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit UserSpendingAndPointsSubmitted(msg.sender, currentBatchId);
    }

    function requestTotalSpendingAndPointsDecryption() external onlyOwner whenNotPaused checkDecryptionCooldown {
        if (currentBatchId == 0) revert InvalidBatchId();

        euint32 memory totalEncryptedSpending = FHE.asEuint32(0);
        euint32 memory totalEncryptedPoints = FHE.asEuint32(0);
        bool initialized = false;

        address[] memory users = new address[](1); // Simplified: single user for demo
        users[0] = owner; // Example: owner is the user

        for (uint i = 0; i < users.length; i++) {
            EncryptedUserData memory data = userEncryptedData[users[i]];
            if (FHE.isInitialized(data.encryptedSpending) && FHE.isInitialized(data.encryptedPoints)) {
                if (!initialized) {
                    totalEncryptedSpending = data.encryptedSpending;
                    totalEncryptedPoints = data.encryptedPoints;
                    initialized = true;
                } else {
                    totalEncryptedSpending = FHE.add(totalEncryptedSpending, data.encryptedSpending);
                    totalEncryptedPoints = FHE.add(totalEncryptedPoints, data.encryptedPoints);
                }
            }
        }

        if (!initialized) { // No data found or not initialized
            totalEncryptedSpending = FHE.asEuint32(0);
            totalEncryptedPoints = FHE.asEuint32(0);
        }
        
        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(totalEncryptedSpending);
        cts[1] = FHE.toBytes32(totalEncryptedPoints);

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        decryptionContexts[requestId] = DecryptionContext({
            batchId: currentBatchId,
            stateHash: stateHash,
            processed: false
        });
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, currentBatchId);
    }

    function myCallback(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        if (decryptionContexts[requestId].processed) revert ReplayAttempt();

        // Rebuild ciphertexts from current state for state verification
        euint32 memory currentTotalEncryptedSpending = FHE.asEuint32(0);
        euint32 memory currentTotalEncryptedPoints = FHE.asEuint32(0);
        bool initialized = false;

        address[] memory users = new address[](1); // Must match requestTotalSpendingAndPointsDecryption
        users[0] = owner;

        for (uint i = 0; i < users.length; i++) {
            EncryptedUserData memory data = userEncryptedData[users[i]];
            if (FHE.isInitialized(data.encryptedSpending) && FHE.isInitialized(data.encryptedPoints)) {
                if (!initialized) {
                    currentTotalEncryptedSpending = data.encryptedSpending;
                    currentTotalEncryptedPoints = data.encryptedPoints;
                    initialized = true;
                } else {
                    currentTotalEncryptedSpending = FHE.add(currentTotalEncryptedSpending, data.encryptedSpending);
                    currentTotalEncryptedPoints = FHE.add(currentTotalEncryptedPoints, data.encryptedPoints);
                }
            }
        }
        if (!initialized) {
            currentTotalEncryptedSpending = FHE.asEuint32(0);
            currentTotalEncryptedPoints = FHE.asEuint32(0);
        }

        bytes32[] memory currentCts = new bytes32[](2);
        currentCts[0] = FHE.toBytes32(currentTotalEncryptedSpending);
        currentCts[1] = FHE.toBytes32(currentTotalEncryptedPoints);

        bytes32 currentStateHash = _hashCiphertexts(currentCts);
        if (currentStateHash != decryptionContexts[requestId].stateHash) {
            revert StateMismatch();
        }

        FHE.checkSignatures(requestId, cleartexts, proof);

        uint256 totalSpending = abi.decode(cleartexts, (uint256));
        uint256 totalPoints = abi.decode(cleartexts[32:], (uint256));

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, decryptionContexts[requestId].batchId, totalSpending, totalPoints);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 memory val) internal pure {
        if (!FHE.isInitialized(val)) {
            val = FHE.asEuint32(0);
        }
    }

    function _requireInitialized(euint32 memory val) internal pure {
        if (!FHE.isInitialized(val)) {
            revert("Ciphertext not initialized");
        }
    }
}